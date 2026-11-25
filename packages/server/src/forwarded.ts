import { carrySocketUpgrade } from './websocket/upgrade';

/**
 * The address a browser asked for, behind a proxy that `serve({ trustProxy: true })` trusts. The
 * proxy ends HTTPS and forwards to a private address, so the request this server sees says `http:`
 * and that address. It names the original in `X-Forwarded-Proto` and `X-Forwarded-Host`.
 *
 * Only behind a proxy: anyone can send these headers to a server that is reached directly.
 */
export function forwardedRequest(request: Request): Request {
  const url = new URL(request.url);
  const protocol = first(request.headers.get('x-forwarded-proto'))?.toLowerCase();
  const host = first(request.headers.get('x-forwarded-host'));
  const scheme = protocol === 'https' || protocol === 'http' ? `${protocol}:` : url.protocol;
  // A host, and an optional port: nothing that would change the path.
  const forwardedHost = host !== undefined && URL.parse(`${scheme}//${host}`)?.host === host.toLowerCase() ? host : url.host;
  const target = new URL(`${url.pathname}${url.search}`, `${scheme}//${forwardedHost}`);
  if (target.href === url.href) return request;
  const init: RequestInit & { duplex?: 'half' } = {
    method: request.method,
    headers: request.headers,
    signal: request.signal,
    redirect: request.redirect,
  };
  if (request.body !== null) {
    init.body = request.body;
    init.duplex = 'half';
  }
  return carrySocketUpgrade(request, new Request(target, init));
}

/** A proxy behind another appends its value: the first is what the browser sent. */
function first(value: string | null): string | undefined {
  const item = value?.split(',', 1)[0]?.trim();
  return item === '' ? undefined : item;
}
