export interface AssetOptions {
  readonly files: readonly string[];
  readonly base?: string;
  readonly assetsDir?: string;
}

export const mimeTypes: Readonly<Record<string, string>> = {
  js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8',
  map: 'application/json; charset=utf-8', webmanifest: 'application/manifest+json; charset=utf-8',
  xml: 'application/xml; charset=utf-8', txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
  pdf: 'application/pdf', wasm: 'application/wasm', zip: 'application/zip',
};

/** A file the build declared, with the precompressed copies it also emitted beside it. */
export interface ResolvedAsset {
  readonly file: string;
  readonly headers: Headers;
  readonly compressed: { readonly br?: string; readonly gzip?: string };
}

export const PLAIN_PATH = /^https?:\/\/[^/?#\\]+(\/(?!\.)[\w-]*(?:[/.][\w-]+)*\/?)(?:\?[^#]*)?$/;

/**
 * Whether the server gives out a file of the build. HTML is always application-owned, and a name that begins with a dot is
 * one to hide, `.env`. Only `/.well-known/` is a folder that others look for by that name: Android's `assetlinks.json`,
 * `security.txt` (https://www.rfc-editor.org/rfc/rfc8615).
 */
export function isServed(file: string): boolean {
  const inside = file.startsWith('.well-known/') ? file.slice('.well-known/'.length) : file;
  return !file.endsWith('.html') && !inside.split('/').some((segment) => segment.startsWith('.'));
}

/** What a browser is told a file is. Apple looks for one that has no ending, and wants it as JSON. */
export function contentTypeOf(file: string): string {
  return file === '.well-known/apple-app-site-association'
    ? mimeTypes.json!
    : mimeTypes[file.split('.').at(-1)!.toLowerCase()] ?? 'application/octet-stream';
}

/** Only serve files declared by the build. */
export function assetResolver(options: AssetOptions) {
  const files = new Set(options.files.filter(isServed));
  const base = options.base ?? '/';
  const assetsDir = (options.assetsDir ?? 'assets').replace(/\/$/, '') + '/';
  if (!base.startsWith('/') || !base.endsWith('/')) throw new TypeError('Asset base must be an absolute URL path ending in /');
  return (request: Request): ResolvedAsset | null | undefined => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return undefined;
    // A page's own path is read as it is written: it has nothing to decode or resolve.
    let pathname = PLAIN_PATH.exec(request.url)?.[1];
    if (pathname === undefined) {
      try { pathname = decodeURIComponent(new URL(request.url).pathname); }
      catch { return undefined; }
    }
    if (!pathname.startsWith(base)) return undefined;
    const file = pathname.slice(base.length);
    if (!files.has(file)) return file.startsWith(assetsDir) ? null : undefined;
    const headers = new Headers({
      'content-type': contentTypeOf(file),
      'x-content-type-options': 'nosniff',
      'cache-control': file.startsWith(assetsDir) && /-[\w-]{8,}\.[^.]+$/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    return {
      file,
      headers,
      compressed: {
        ...(files.has(file + '.br') ? { br: file + '.br' } : {}),
        ...(files.has(file + '.gz') ? { gzip: file + '.gz' } : {}),
      },
    };
  };
}

/** A file opened by a runtime: its size, when it changed, and its bytes, whole or a range. */
export interface OpenedAsset {
  readonly size: number;
  readonly modified: number;
  body(range?: { readonly start: number; readonly end: number }): BodyInit;
}

/** The encodings the request accepts, in our order of preference, that a copy exists for. */
export function acceptedEncoding(request: Request, compressed: ResolvedAsset['compressed']): 'br' | 'gzip' | undefined {
  if (compressed.br === undefined && compressed.gzip === undefined) return undefined;
  const header = request.headers.get('accept-encoding');
  if (header === null || header === '') return undefined;
  const accepted = header.split(',').map((part) => {
    const [name = '', ...parameters] = part.trim().split(';').map((piece) => piece.trim());
    const quality = parameters.find((parameter) => parameter.startsWith('q='));
    return { name: name.toLowerCase(), refused: quality !== undefined && Number(quality.slice(2)) === 0 };
  });
  const allows = (name: string) => accepted.some((entry) => entry.name === name && !entry.refused);
  if (compressed.br !== undefined && allows('br')) return 'br';
  if (compressed.gzip !== undefined && allows('gzip')) return 'gzip';
  return undefined;
}

/** `bytes=start-end`, `bytes=start-` or `bytes=-suffix`; several ranges are served whole. */
export function requestedRange(header: string, size: number): { start: number; end: number } | 'unsatisfiable' | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return undefined;
  const [, first = '', last = ''] = match;
  if (first === '' && last === '') return undefined;
  let start: number;
  let end: number;
  if (first === '') {
    const suffix = Number(last);
    if (suffix === 0) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(first);
    end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
  }
  if (start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}

/** Whether `If-None-Match` names this ETag, or `*`. Weak comparison, as for GET. */
export function notModified(request: Request, etag: string): boolean {
  const header = request.headers.get('if-none-match');
  if (header === null) return false;
  const opaque = (tag: string) => tag.trim().replace(/^W\//, '');
  return header.split(',').some((tag) => tag.trim() === '*' || opaque(tag) === opaque(etag));
}

/**
 * The response for a resolved asset, the same on every runtime with a disk (FINALIZE P2): a
 * precompressed copy when the browser accepts it, an ETag and `Last-Modified`, 304 for a copy the
 * browser has, and one byte range (206, or 416 when it lies outside the file). `open` reads a file
 * the build declared; `null` when it is missing.
 */
export async function assetResponse(
  request: Request,
  asset: ResolvedAsset,
  open: (file: string) => Promise<OpenedAsset | null>,
): Promise<Response> {
  const range = request.headers.get('range');
  // A range counts bytes of the file itself: never of a compressed copy.
  let encoding = range === null ? acceptedEncoding(request, asset.compressed) : undefined;
  let opened = encoding === undefined ? null : await open(asset.compressed[encoding]!);
  if (opened === null) {
    encoding = undefined;
    opened = await open(asset.file);
  }
  if (opened === null) return new Response('Not Found', { status: 404 });

  const headers = new Headers(asset.headers);
  if (asset.compressed.br !== undefined || asset.compressed.gzip !== undefined) headers.set('vary', 'accept-encoding');
  if (encoding !== undefined) headers.set('content-encoding', encoding);
  else headers.set('accept-ranges', 'bytes');
  const etag = `W/"${opened.size.toString(36)}-${Math.floor(opened.modified).toString(36)}${encoding === undefined ? '' : `-${encoding}`}"`;
  headers.set('etag', etag);
  headers.set('last-modified', new Date(opened.modified).toUTCString());
  if (notModified(request, etag)) return new Response(null, { status: 304, headers });

  const head = request.method === 'HEAD';
  const wanted = range === null || encoding !== undefined ? undefined : requestedRange(range, opened.size);
  if (wanted === 'unsatisfiable') {
    headers.set('content-range', `bytes */${opened.size}`);
    return new Response(null, { status: 416, headers });
  }
  if (wanted !== undefined) {
    headers.set('content-range', `bytes ${wanted.start}-${wanted.end}/${opened.size}`);
    headers.set('content-length', String(wanted.end - wanted.start + 1));
    return new Response(head ? null : opened.body(wanted), { status: 206, headers });
  }
  headers.set('content-length', String(opened.size));
  return new Response(head ? null : opened.body(), { headers });
}
