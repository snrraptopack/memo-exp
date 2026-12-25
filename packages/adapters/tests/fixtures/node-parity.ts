/**
 * One backend, served by Node as `MODE` says: `real` gives handlers a real `Request` and reads a real
 * `Response` (`createNodeHandler`), `host` is what a build runs (`createNodeHost`). Everything a
 * handler sees and a browser gets must be the same (`node-host.test.ts`).
 */
import '../../src/node-globals';
import { createServer, type RequestListener } from 'node:http';
import { createNodeHandler, createNodeHost } from '../../src/node';
import { json } from '../../../server/src/json';
import { normalizeHandlerResult } from '../../../server/src/handler-results';

class OwnRequest extends Request {
  readonly own = true;
}

const thrown = (error: unknown): string => `${(error as Error).name}`;
const attempt = async (run: () => unknown): Promise<unknown> => {
  try {
    return await run();
  } catch (error) {
    return `threw ${thrown(error)}`;
  }
};
const listed = (headers: Headers): string[][] => [...headers].filter(([name]) => name !== 'host' && name !== 'connection').map((entry) => [...entry]);

/** What a client that left was seen as, for the client that asks next. */
const left: Record<string, unknown> = {};

const handlers: Record<string, (request: Request) => unknown> = {
  '/address': (request) => ({ url: request.url, method: request.method }),
  '/kind': (request) => ({
    request: request instanceof Request, headers: request.headers instanceof Headers, own: new OwnRequest(request).own,
    tag: String(request), headersTag: String(request.headers), signal: request.signal instanceof AbortSignal, same: request.headers === request.headers,
    cache: request.cache, credentials: request.credentials, destination: request.destination, integrity: request.integrity,
    keepalive: request.keepalive, mode: request.mode, redirect: request.redirect, referrer: request.referrer, referrerPolicy: request.referrerPolicy,
    body: request.body === null, bodyUsed: request.bodyUsed,
  }),
  '/headers': async (request) => {
    const { headers } = request;
    const before = [headers.get('X-One'), headers.get('x-none'), headers.has('X-ONE'), headers.has('x-none'), headers.get('constructor'), headers.get('cookie'), headers.get('x-twice'), headers.get('x-empty')];
    const wrong = [await attempt(() => headers.get('a b')), await attempt(() => headers.has('')), await attempt(() => headers.set('x-a', 'one\r\nx-b: two')), await attempt(() => headers.set('x y', '1'))];
    const seen: string[] = [];
    headers.forEach((value, name, all) => { if (name.startsWith('x-')) seen.push(`${name}=${value} ${all === headers}`); });
    headers.set('X-Set', ' trimmed ');
    headers.set('x-one', 'changed');
    headers.append('x-one', 'and more');
    headers.delete('x-twice');
    const copy = new Request(request);
    return { before, wrong, seen, after: listed(headers), copied: listed(copy.headers), made: listed(new Headers(headers)), keys: [...headers.keys()].length, cookies: headers.getSetCookie() };
  },
  '/text': async (request) => ({ used: request.bodyUsed, text: await request.text(), after: request.bodyUsed, again: await attempt(() => request.text()), clone: await attempt(() => request.clone()), body: await attempt(() => request.body?.locked) }),
  '/json': async (request) => attempt(() => request.json()),
  '/bytes': async (request) => ({ size: (await request.arrayBuffer()).byteLength, again: await attempt(() => request.json()) }),
  '/form': async (request) => attempt(async () => [...await request.formData()].map(([name, value]) => [name, typeof value === 'string' ? value : `${value.name}:${value.size}`])),
  '/clone': async (request) => {
    const copy = request.clone();
    return [await copy.text(), await request.text(), copy.url === request.url, request.bodyUsed];
  },
  '/copy': async (request) => {
    const copy = new Request(request, { headers: { 'x-new': '1' } });
    return [await copy.text(), copy.method, listed(copy.headers), request.bodyUsed, await attempt(() => request.text())];
  },
  '/as-init': async (request) => {
    const copy = new Request('http://other.test/there', request);
    return [copy.url, copy.method, await copy.text(), copy.headers.get('x-one')];
  },
  '/part': async (request) => {
    const reader = request.body!.getReader();
    const first = await reader.read();
    await reader.cancel();
    return (first.value?.byteLength ?? 0) > 0;
  },
  '/unread': () => json({ unread: true }, { status: 413 }),
  '/proxied': async (request) => {
    const to = new URL('/headers-of-proxied', request.url);
    // As a handler passes a request on: the request itself, to an address it chose.
    const answer = await fetch(new Request(to, request));
    return [answer.status, await answer.text()];
  },
  '/fetch-itself': async (request) => {
    if (request.headers.has('x-once')) return [request.method, await request.text()];
    request.headers.set('x-once', '1');
    request.headers.delete('content-length');
    const answer = await fetch(request);
    return [answer.status, await answer.json()];
  },
  '/headers-of-proxied': async (request) => [request.method, request.headers.get('x-one'), await request.text()],
  '/leaves': async (request) => {
    left.early = false;
    request.signal.addEventListener('abort', () => { left.early = `${thrown(request.signal.reason)} ${request.signal.aborted}`; });
    left.body = attempt(() => request.text());
    await new Promise((resolve) => { setTimeout(resolve, 150); });
    left.settled = await left.body;
    return 'nobody hears this';
  },
  '/leaves-unasked': async (request) => {
    await new Promise((resolve) => { setTimeout(resolve, 150); });
    // Asked for only now that the client is gone.
    left.late = request.signal.aborted;
    return 'nobody hears this';
  },
  '/left': () => left,

  '/answer/text': () => 'plain ünïcode',
  '/answer/nothing': () => undefined,
  '/answer/json': () => json({ a: 'é' }, { status: 201, headers: { 'X-Own': '1', 'content-type': 'application/problem+json' } }),
  '/answer/status-text': () => json({ a: 1 }, { status: 202, statusText: 'Taken' }),
  '/answer/pairs': () => json(1, { headers: [['x-a', '1'], ['x-a', '2'], ['set-cookie', 'a=1'], ['set-cookie', 'b=2']] }),
  '/answer/headers': () => json(1, { headers: new Headers({ 'x-a': '1', 'content-type': 'text/x' }) }),
  '/answer/cookies': () => {
    const response = json({ in: true });
    response.headers.append('set-cookie', 'a=1');
    response.headers.append('Set-Cookie', 'b=2');
    return response;
  },
  '/answer/one-cookie': () => {
    const response = json({ in: true });
    response.headers.set('set-cookie', 'a=1');
    response.headers.set('X-Late', 'yes');
    response.headers.delete('x-none');
    return response;
  },
  '/answer/injected': () => {
    const response = json(1);
    response.headers.set('x-a', 'one\r\nx-b: two');
    return response;
  },
  '/answer/injected-init': () => json(1, { headers: { 'x-a': 'one\nx-b: two' } }),
  '/answer/bad-status': () => json(1, { status: 99 }),
  '/answer/no-body-status': () => json(1, { status: 204 }),
  '/answer/copy': () => {
    const made = json({ a: 1 }, { status: 203, headers: { 'x-a': '1' } });
    return new Response(made.body, made);
  },
  '/answer/clone': async () => {
    const made = json({ a: 1 }, { headers: { 'x-a': '1' } });
    const copy = made.clone();
    return [await made.json(), await copy.text(), copy.status, copy.headers.get('x-a'), made.bodyUsed, await attempt(() => made.text())];
  },
  '/answer/looks': async () => {
    const made = json({ a: 1 });
    return [made instanceof Response, String(made), made.ok, made.type, made.url, made.redirected, made.status, made.statusText, made.bodyUsed, made.body instanceof ReadableStream, new TextDecoder().decode(await made.arrayBuffer()), made.bodyUsed];
  },
  '/answer/read': async () => {
    const made = json({ a: 1 });
    await made.text();
    return made;
  },
  '/answer/read-with-cookie': async () => {
    const made = json({ a: 1 }, { headers: { 'set-cookie': 'session=1' } });
    await made.text();
    return made;
  },
  '/answer/stream': () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('one ')); c.enqueue(new TextEncoder().encode('two')); c.close(); } })),
  '/answer/fails': () => { throw new Error('down'); },
  '/answer/fails-later': async () => { throw new Error('down'); },
};

const fetchOf = async (request: Request): Promise<Response> => {
  const handler = handlers[new URL(request.url).pathname];
  return normalizeHandlerResult(await (handler ?? handlers['/address'])!(request));
};

console.error = () => {};
let listener: RequestListener;
if (process.env.MODE === 'host') {
  listener = createNodeHost({ fetch: fetchOf }).listener;
} else {
  const handler = createNodeHandler(fetchOf);
  listener = (incoming, outgoing) => {
    void handler(incoming, outgoing).catch((error: Error) => {
      if (outgoing.headersSent) {
        outgoing.destroy(error);
        return;
      }
      for (const name of outgoing.getHeaderNames()) outgoing.removeHeader(name);
      outgoing.statusCode = 500;
      outgoing.end('Internal Server Error');
    });
  };
}
const server = createServer(listener);
server.listen(0, '127.0.0.1', () => { console.log(`port:${(server.address() as { port: number }).port}`); });
