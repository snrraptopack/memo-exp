/**
 * Local loopback proxy for desktop media (`<img>`, `<audio>`, `<video>`).
 *
 * Lynxtron's built-in image and media loaders talk to URLs directly and do not share the desktop
 * host's cookie jar (`cookies.js`), so any server that gates media behind a session cookie
 * replies 401. This server listens on `127.0.0.1` behind a random per-launch token, forwards
 * same-origin GET/HEAD requests to the app's server with `cookies.headerFor()`, and streams the
 * response back to Lynxtron.
 */
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';

const MOST_REDIRECTS = 10;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const FORWARD_REQUEST_HEADERS = ['accept', 'range', 'if-none-match', 'if-modified-since'];
const FORWARD_RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'cache-control',
  'etag',
  'last-modified',
];

/**
 * Start a loopback proxy forwarding `<base>/<path>` to `server`'s origin with `cookies`.
 * Resolves to `{ base, close }` once the ephemeral port is bound.
 */
export function startMediaProxy(serverUrl, cookies) {
  const origin = new URL(serverUrl).origin;
  const prefix = `/${randomBytes(16).toString('hex')}`;

  const server = createServer(async (req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const rawUrl = req.url ?? '';
    if ((method !== 'GET' && method !== 'HEAD') || !rawUrl.startsWith(`${prefix}/`)) {
      res.writeHead(404);
      res.end();
      return;
    }

    const upstreamPath = rawUrl.slice(prefix.length);
    let current = `${origin}${upstreamPath}`;

    try {
      let response;
      for (let hops = 0; hops <= MOST_REDIRECTS; hops++) {
        const headers = new Headers();
        for (const name of FORWARD_REQUEST_HEADERS) {
          const value = req.headers[name];
          if (typeof value === 'string') {
            headers.set(name, value);
          }
        }
        if (new URL(current).origin === origin) {
          const cookie = cookies.headerFor(current);
          if (cookie !== undefined) {
            headers.set('cookie', cookie);
          }
        }

        response = await fetch(current, { method, headers, redirect: 'manual' });
        const setCookies = response.headers.getSetCookie?.() ?? [];
        if (setCookies.length > 0) {
          cookies.keep(current, setCookies);
        }

        const location = response.headers.get('location');
        if (!REDIRECTS.has(response.status) || location === null) {
          break;
        }
        await response.body?.cancel();
        current = new URL(location, current).href;
      }

      const outHeaders = {};
      for (const name of FORWARD_RESPONSE_HEADERS) {
        const value = response.headers.get(name);
        if (value !== null) {
          outHeaders[name] = value;
        }
      }
      res.writeHead(response.status, outHeaders);
      if (method === 'HEAD' || response.body === null) {
        res.end();
        return;
      }
      Readable.fromWeb(response.body).pipe(res);
    } catch {
      if (!res.headersSent) {
        res.writeHead(502);
      }
      res.end();
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.unref();
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      resolve({
        base: `http://127.0.0.1:${port}${prefix}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}
