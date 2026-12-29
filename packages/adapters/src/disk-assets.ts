/**
 * Disk-backed production asset handler shared by Node and Bun (`node.ts`, `bun.ts`).
 *
 * Precomputes build-declared metadata once at startup and serves small files (<= 2 MiB,
 * up to 32 MiB total) synchronously from an in-memory cache:
 * - Content-hashed immutable assets (`cache-control: ... immutable`) skip disk syscalls
 *   completely after the first load.
 * - Unhashed assets (`public/poster.svg`, `robots.txt`) validate `(size, mtimeMs)` with a
 *   synchronous `statSync` (no libuv threadpool roundtrip, no file open/read/stream on hit)
 *   so edits on disk are observed immediately while avoiding per-request stream overhead.
 * - Files larger than 2 MiB fall back to runtime streaming (`openLarge`) to keep memory bounded.
 */
import { readFileSync, statSync, type Stats } from 'node:fs';
import {
  acceptedEncoding,
  mimeTypes,
  notModified,
  PLAIN_PATH,
  requestedRange,
  type AssetOptions,
  type OpenedAsset,
} from './assets';
import type { HeaderRecord } from './node-headers';

const MAX_CACHED_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_CACHE_BYTES = 32 * 1024 * 1024;
const HASHED_ASSET = /-[\w-]{8,}\.[^.]+$/;

interface DeclaredAsset {
  readonly file: string;
  readonly path: URL;
  readonly contentType: string;
  readonly cacheControl: string;
  readonly immutable: boolean;
  readonly compressed: { readonly br?: string; readonly gzip?: string };
  readonly brPath: URL | undefined;
  readonly gzipPath: URL | undefined;
  readonly hasCompressed: boolean;
}

interface CachedFile {
  readonly size: number;
  readonly modified: number;
  readonly bytes: Uint8Array;
  readonly etag: string;
  readonly lastModified: string;
  readonly headers200: HeaderRecord;
  readonly headers304: HeaderRecord;
}

export interface DiskAssetRuntime {
  /** Build a response from an in-memory buffer (or `null` for HEAD/304/416) and a prebuilt header record. */
  makeResponse(body: Uint8Array | null, status: number, headers: HeaderRecord): Response;
  /** Open a large (> 2 MiB) asset for streaming instead of buffering it in memory. */
  openLarge(path: URL, stats: Stats): OpenedAsset;
}

function assetUrl(name: string, root: URL): URL {
  return new URL(name.split('/').map(encodeURIComponent).join('/'), root);
}

function formatEtag(size: number, modified: number, encoding: 'br' | 'gzip' | undefined): string {
  return `W/"${size.toString(36)}-${Math.floor(modified).toString(36)}${encoding === undefined ? '' : `-${encoding}`}"`;
}

function baseHeaders(
  asset: DeclaredAsset,
  encoding: 'br' | 'gzip' | undefined,
  etag: string,
  lastModified: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': asset.contentType,
    'x-content-type-options': 'nosniff',
    'cache-control': asset.cacheControl,
    etag,
    'last-modified': lastModified,
  };
  if (asset.hasCompressed) headers.vary = 'accept-encoding';
  if (encoding !== undefined) headers['content-encoding'] = encoding;
  else headers['accept-ranges'] = 'bytes';
  return headers;
}

function readStats(path: URL): Stats | null {
  const stats = statSync(path, { throwIfNoEntry: false });
  return stats !== undefined && stats.isFile() ? stats : null;
}

export function createDiskAssetHandler(
  root: URL,
  options: AssetOptions,
  runtime: DiskAssetRuntime,
) {
  const fileSet = new Set(options.files.filter((file) => !file.endsWith('.html')
    && !file.split('/').some((segment) => segment.startsWith('.'))));
  const base = options.base ?? '/';
  const assetsDir = (options.assetsDir ?? 'assets').replace(/\/$/, '') + '/';
  if (!base.startsWith('/') || !base.endsWith('/')) {
    throw new TypeError('Asset base must be an absolute URL path ending in /');
  }

  const declared = new Map<string, DeclaredAsset>();
  for (const file of fileSet) {
    const ext = file.split('.').at(-1)!.toLowerCase();
    const immutable = file.startsWith(assetsDir) && HASHED_ASSET.test(file);
    const br = fileSet.has(file + '.br') ? file + '.br' : undefined;
    const gzip = fileSet.has(file + '.gz') ? file + '.gz' : undefined;
    declared.set(file, {
      file,
      path: assetUrl(file, root),
      contentType: mimeTypes[ext] ?? 'application/octet-stream',
      cacheControl: immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      immutable,
      compressed: {
        ...(br === undefined ? {} : { br }),
        ...(gzip === undefined ? {} : { gzip }),
      },
      brPath: br === undefined ? undefined : assetUrl(br, root),
      gzipPath: gzip === undefined ? undefined : assetUrl(gzip, root),
      hasCompressed: br !== undefined || gzip !== undefined,
    });
  }

  const cache = new Map<string, CachedFile>();
  let totalCachedBytes = 0;

  function loadEntry(
    asset: DeclaredAsset,
    encoding: 'br' | 'gzip' | undefined,
    path: URL,
  ): { readonly cached: CachedFile } | { readonly large: { readonly path: URL; readonly stats: Stats } } | null {
    const key = encoding === undefined ? asset.file : `${asset.file}\0${encoding}`;
    const existing = cache.get(key);
    if (existing !== undefined && asset.immutable) {
      return { cached: existing };
    }
    const stats = readStats(path);
    if (stats === null) {
      if (existing !== undefined) {
        cache.delete(key);
        totalCachedBytes -= existing.bytes.byteLength;
      }
      return null;
    }
    if (existing !== undefined && existing.size === stats.size && existing.modified === stats.mtimeMs) {
      return { cached: existing };
    }
    if (stats.size > MAX_CACHED_FILE_BYTES) {
      if (existing !== undefined) {
        cache.delete(key);
        totalCachedBytes -= existing.bytes.byteLength;
      }
      return { large: { path, stats } };
    }
    let bytes: Uint8Array;
    try {
      bytes = readFileSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    const etag = formatEtag(bytes.byteLength, stats.mtimeMs, encoding);
    const lastModified = new Date(stats.mtimeMs).toUTCString();
    const headers304 = baseHeaders(asset, encoding, etag, lastModified);
    const headers200: Record<string, string> = { ...headers304, 'content-length': String(bytes.byteLength) };
    const entry: CachedFile = {
      size: bytes.byteLength,
      modified: stats.mtimeMs,
      bytes,
      etag,
      lastModified,
      headers200,
      headers304,
    };
    if (existing !== undefined) {
      totalCachedBytes -= existing.bytes.byteLength;
      cache.delete(key);
    }
    if (totalCachedBytes + bytes.byteLength <= MAX_TOTAL_CACHE_BYTES) {
      cache.set(key, entry);
      totalCachedBytes += bytes.byteLength;
    }
    return { cached: entry };
  }

  const notFoundHeaders: HeaderRecord = { 'content-type': 'text/plain; charset=utf-8', 'content-length': '9' };
  const notFoundBytes = new TextEncoder().encode('Not Found');

  return (request: Request): Response | undefined => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return undefined;
    let pathname = PLAIN_PATH.exec(request.url)?.[1];
    if (pathname === undefined) {
      try { pathname = decodeURIComponent(new URL(request.url).pathname); }
      catch { return undefined; }
    }
    if (!pathname.startsWith(base)) return undefined;
    const file = pathname.slice(base.length);
    const asset = declared.get(file);
    const head = request.method === 'HEAD';
    if (asset === undefined) {
      return file.startsWith(assetsDir) ? runtime.makeResponse(head ? null : notFoundBytes, 404, notFoundHeaders) : undefined;
    }

    const range = request.headers.get('range');
    let encoding = range === null && asset.hasCompressed ? acceptedEncoding(request, asset.compressed) : undefined;
    let loaded = encoding === undefined
      ? null
      : loadEntry(asset, encoding, encoding === 'br' ? asset.brPath! : asset.gzipPath!);
    if (loaded === null) {
      encoding = undefined;
      loaded = loadEntry(asset, undefined, asset.path);
    }
    if (loaded === null) {
      return runtime.makeResponse(head ? null : notFoundBytes, 404, notFoundHeaders);
    }

    if ('cached' in loaded) {
      const entry = loaded.cached;
      if (notModified(request, entry.etag)) {
        return runtime.makeResponse(null, 304, entry.headers304);
      }
      const wanted = range === null || encoding !== undefined ? undefined : requestedRange(range, entry.size);
      if (wanted === 'unsatisfiable') {
        return runtime.makeResponse(null, 416, { ...entry.headers304, 'content-range': `bytes */${entry.size}` });
      }
      if (wanted !== undefined) {
        const length = wanted.end - wanted.start + 1;
        return runtime.makeResponse(
          head ? null : entry.bytes.subarray(wanted.start, wanted.end + 1),
          206,
          {
            ...entry.headers304,
            'content-range': `bytes ${wanted.start}-${wanted.end}/${entry.size}`,
            'content-length': String(length),
          },
        );
      }
      return runtime.makeResponse(head ? null : entry.bytes, 200, entry.headers200);
    }

    // Large file (> 2 MiB): stream directly without buffering the whole file in memory.
    const { path, stats } = loaded.large;
    const opened = runtime.openLarge(path, stats);
    const etag = formatEtag(opened.size, opened.modified, encoding);
    const lastModified = new Date(opened.modified).toUTCString();
    const headers = baseHeaders(asset, encoding, etag, lastModified);
    if (notModified(request, etag)) {
      return runtime.makeResponse(null, 304, headers);
    }
    const wanted = range === null || encoding !== undefined ? undefined : requestedRange(range, opened.size);
    if (wanted === 'unsatisfiable') {
      headers['content-range'] = `bytes */${opened.size}`;
      return runtime.makeResponse(null, 416, headers);
    }
    if (wanted !== undefined) {
      headers['content-range'] = `bytes ${wanted.start}-${wanted.end}/${opened.size}`;
      headers['content-length'] = String(wanted.end - wanted.start + 1);
      return new Response(head ? null : opened.body(wanted), { status: 206, headers });
    }
    headers['content-length'] = String(opened.size);
    return new Response(head ? null : opened.body(), { headers });
  };
}
