import type { WebHandler } from './index';
import { assetResolver, assetResponse, type AssetOptions } from './assets';

export type BunFetch = (request: Request) => Response | Promise<Response>;

/**
 * Bun.serve already speaks Web Request/Response; this adapter preserves the
 * common handler contract while normalizing synchronous handlers to promises.
 */
export function createBunFetch(handler: WebHandler): BunFetch {
  return (request) => handler(request);
}

/** Generated production integration: native file responses without static middleware. */
export function createAssetHandler(root: URL, options: AssetOptions) {
  const resolveAsset = assetResolver(options);
  return (request: Request): Response | undefined | Promise<Response | undefined> => {
    const asset = resolveAsset(request);
    if (asset === undefined) return undefined;
    if (asset === null) return new Response('Not Found', { status: 404 });
    return assetResponse(request, asset, async (name) => {
      const file = Bun.file(new URL(name.split('/').map(encodeURIComponent).join('/'), root));
      if (!await file.exists()) return null;
      return {
        size: file.size,
        modified: file.lastModified,
        body: (range) => range === undefined ? file : file.slice(range.start, range.end + 1),
      };
    });
  };
}

export { createServerDrain, DEFAULT_SHUTDOWN_TIMEOUT, stopWithProcess, type ServerDrain } from './graceful';
