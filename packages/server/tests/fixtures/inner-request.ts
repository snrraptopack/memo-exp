/**
 * What a server function can do with the request of a page that asks for it (`src/inner-request.ts`),
 * done with a real `Request` and with ours, and printed as JSON for `inner-request.test.ts`. Run by
 * Node, whose built host is the only place ours is used.
 */
import '../../../adapters/src/node-globals';
import { forwardedHeaders, InnerRequest, signalOf } from '../../src/inner-request';

const URL_ASKED = 'http://app.test/_fn/read?args=%5B1%5D';
const page = (signal?: AbortSignal): Request => new Request('http://app.test/', {
  headers: { cookie: 'a=1', 'user-agent': 'browser', 'accept-language': 'en', 'x-private': 'page' },
  ...(signal === undefined ? {} : { signal }),
});

type Make = (parent: Request, init: RequestInit) => Request;
const real: Make = (parent, init) => new Request(URL_ASKED, {
  ...init, headers: forwardedHeaders(init.headers, parent), signal: signalOf([parent.signal, init.signal])!,
});
const ours: Make = (parent, init) => {
  const made = InnerRequest.of(URL_ASKED, parent, init);
  if (made === undefined) throw new Error('not taken');
  return made;
};

const listed = (headers: Headers): string[][] => [...headers].map((entry) => [...entry]);
const attempt = async (run: () => unknown): Promise<unknown> => {
  try {
    return await run();
  } catch (error) {
    return `threw ${(error as Error).name}`;
  }
};

class OwnRequest extends Request {
  readonly own = true;
}

const reads: Record<string, (make: Make) => unknown> = {
  address: (make) => {
    const request = make(page(), {});
    return [request.url, request.method, make(page(), { method: 'HEAD' }).method];
  },
  kind: (make) => {
    const request = make(page(), {});
    return [
      request instanceof Request, String(request), request.headers instanceof Headers, request.headers === request.headers,
      request.signal instanceof AbortSignal, request.signal === request.signal, request.body, request.bodyUsed,
      request.cache, request.credentials, request.destination, request.integrity, request.keepalive, request.mode,
      request.redirect, request.referrer, request.referrerPolicy, (request as unknown as { duplex: string }).duplex,
    ];
  },
  options: (make) => {
    const request = make(page(), { cache: 'no-store', credentials: 'omit', redirect: 'manual' });
    return [request.cache, request.credentials, request.redirect];
  },
  headers: (make) => {
    const request = make(page(), { headers: { cookie: 'b=2', 'X-Own': 'yes' } });
    request.headers.set('x-later', '1');
    request.headers.delete('user-agent');
    return [listed(request.headers), listed(new Request(request).headers), listed(request.clone().headers)];
  },
  copies: async (make) => {
    const request = make(page(), { headers: { 'x-own': 'yes' } });
    const changed = new Request(request, { method: 'POST', body: 'text', headers: { 'x-new': '1' } });
    const moved = new Request('http://other.test/', request);
    const own = new OwnRequest(request);
    return [
      changed.url, changed.method, await changed.text(), listed(changed.headers), moved.url, listed(moved.headers),
      own.own, own.url, listed(own.headers),
    ];
  },
  body: async (make) => [
    await make(page(), {}).text(), await attempt(() => make(page(), {}).json()), (await make(page(), {}).arrayBuffer()).byteLength,
    (await make(page(), {}).blob()).size, (await make(page(), {}).bytes()).length, await attempt(() => make(page(), {}).formData()),
  ],
  signals: async (make) => {
    const browser = new AbortController();
    const reader = new AbortController();
    const seen: string[] = [];
    const both = make(page(browser.signal), { signal: reader.signal });
    const copy = new Request(both);
    both.signal.addEventListener('abort', () => seen.push(`stopped: ${String(both.signal.reason)}`));
    const before = [both.signal.aborted, copy.signal.aborted];
    browser.abort('left');
    const after = [both.signal.aborted, copy.signal.aborted, make(page(browser.signal), {}).signal.aborted];
    const other = make(page(), { signal: reader.signal });
    reader.abort('enough');
    return [before, after, seen, other.signal.aborted];
  },
  asking: (make) => {
    const gone = AbortSignal.abort();
    return [
      InnerRequest.streamMode(make(page(), {})), InnerRequest.streamMode(make(page(), { headers: { 'X-Aw-Stream': 'live' } })),
      InnerRequest.streamMode(make(page(), { headers: new Headers({ 'x-aw-stream': 'stream' }) })),
      InnerRequest.checkReader(make(page(), {})) === undefined,
    ].concat([{ parent: page(gone), init: {} }, { parent: page(), init: {} }, { parent: page(), init: { signal: gone } }].map(({ parent, init }) => {
      try {
        InnerRequest.checkReader(make(parent, init));
        return 'reading';
      } catch (error) {
        return (error as Error).name;
      }
    }));
  },
  fetched: async (make) => {
    const { createServer } = await import('node:http');
    const server = createServer((request, response) => response.end(`${request.method} ${request.url} ${request.headers['x-own']} ${request.headers.cookie}`));
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    const { port } = server.address() as { port: number };
    const request = make(page(), { headers: { 'x-own': 'yes' } });
    // Its own address leads nowhere, so it is sent on, as a proxying function does.
    const text = await (await fetch(new Request(`http://127.0.0.1:${port}/there`, request))).text();
    const direct = await attempt(() => fetch(request));
    server.close();
    return [text, direct];
  },
};

const seen: Record<string, unknown> = {};
for (const [name, read] of Object.entries(reads)) seen[name] = [await read(real), await read(ours)];
// What it leaves to a real request.
seen.refused = [
  InnerRequest.of(URL_ASKED, page(), { method: 'POST' }) === undefined,
  InnerRequest.of(URL_ASKED, page(), { method: 'GET', body: '' }) === undefined,
  InnerRequest.of(URL_ASKED, page(), {}) === undefined,
];
console.log(JSON.stringify(seen));
