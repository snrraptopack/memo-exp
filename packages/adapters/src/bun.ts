import type { WebHandler } from './index';
import type { AssetOptions } from './assets';
import { createDiskAssetHandler } from './disk-assets';

export type BunFetch = (request: Request) => Response | Promise<Response>;

/**
 * Bun.serve already speaks Web Request/Response; this adapter preserves the
 * common handler contract while normalizing synchronous handlers to promises.
 */
export function createBunFetch(handler: WebHandler): BunFetch {
  return (request) => handler(request);
}

/** Generated production integration: cached in-memory small assets, native streaming for large files. */
export function createAssetHandler(root: URL, options: AssetOptions) {
  return createDiskAssetHandler(root, options, {
    makeResponse: (body, status, headers) => new Response(body as BodyInit | null, { status, headers: headers as HeadersInit }),
    openLarge: (path, stats) => {
      const file = Bun.file(path);
      return {
        size: stats.size,
        modified: stats.mtimeMs,
        body: (range) => range === undefined ? file : file.slice(range.start, range.end + 1),
      };
    },
  });
}

export { createServerDrain, DEFAULT_SHUTDOWN_TIMEOUT, stopWithProcess, type ServerDrain } from './graceful';
