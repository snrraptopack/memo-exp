/**
 * The main thread's `fetch` (`src/web-platform/fetch.ts`) over the background thread's network
 * (`src/network/background.ts`), tested in Bun against a real server. The phone's network,
 * `lynxNetwork`, is given Bun's `fetch` in place of Lynx's; the messages between them are the
 * ones the two threads exchange.
 */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { lynxNetwork, noNetwork, type LynxFetch } from '../src/network/background';
import type { NetworkChannel, NetworkRequest } from '../src/network/messages';
import { AbortController } from '../src/web-platform/abort';
import { createFetch } from '../src/web-platform/fetch';

/** Whether the server saw the endless response's request end. */
let endlessClosed = false;

let server: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === '/echo') {
        return new globalThis.Response(await request.arrayBuffer(), {
          headers: { 'content-type': request.headers.get('content-type') ?? 'none' },
        });
      }
      if (path === '/stream') {
        return new globalThis.Response(new globalThis.ReadableStream({
          async start(controller) {
            for (const part of ['one ', 'two ', 'three']) {
              controller.enqueue(new TextEncoder().encode(part));
              await Bun.sleep(150);
            }
            controller.close();
          },
        }));
      }
      if (path === '/endless') {
        let timer: ReturnType<typeof setInterval>;
        return new globalThis.Response(new globalThis.ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('tick'));
            timer = setInterval(() => controller.enqueue(new TextEncoder().encode('tick')), 50);
          },
          cancel() {
            clearInterval(timer);
            endlessClosed = true;
          },
        }));
      }
      if (path === '/slow') {
        await Bun.sleep(1000);
        return new globalThis.Response('late');
      }
      return new globalThis.Response('not found', { status: 404 });
    },
  });
});

afterAll(() => {
  server.stop(true);
});

/** Lynx's `fetch`, played by Bun's: the same request, its body as a stream. */
const bunAsLynx: LynxFetch = (url, init) => globalThis.fetch(url, {
  method: init.method,
  headers: init.headers,
  body: init.body,
  signal: init.signal as unknown as globalThis.AbortSignal,
}) as unknown as ReturnType<LynxFetch>;

/** A `fetch` as the main thread has it, over the phone's network. */
function mainThreadFetch() {
  return createFetch(lynxNetwork(bunAsLynx));
}

function url(path: string): string {
  return new URL(path, server.url).href;
}

it('sends a body and reads the response', async () => {
  const fetch = mainThreadFetch();
  const response = await fetch(url('/echo'), { method: 'POST', body: JSON.stringify({ a: 1 }) });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('text/plain;charset=UTF-8');
  expect(await response.json()).toEqual({ a: 1 });
});

it('sends bytes that are not text as they are', async () => {
  const fetch = mainThreadFetch();
  const sent = new Uint8Array([0xff, 0x00, 0xc3, 0x28]);
  const response = await fetch(url('/echo'), { method: 'POST', body: sent });
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...sent]);
});

it('hands each chunk to the reader as it arrives', async () => {
  const fetch = mainThreadFetch();
  const response = await fetch(url('/stream'));
  const reader = response.body!.getReader();

  const started = Date.now();
  const first = await reader.read();
  const firstAfter = Date.now() - started;
  let rest = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    rest += new TextDecoder().decode(value);
  }

  expect(new TextDecoder().decode(first.value)).toBe('one ');
  expect(rest).toBe('two three');
  // The whole body takes 450 ms; the first chunk comes long before that.
  expect(firstAfter).toBeLessThan(200);
});

it('stops the request when aborted during the body, and the read fails', async () => {
  const fetch = mainThreadFetch();
  const controller = new AbortController();
  const response = await fetch(url('/endless'), { signal: controller.signal });
  const reader = response.body!.getReader();
  await reader.read();

  controller.abort();
  await expect(reader.read()).rejects.toThrow('aborted');
  await Bun.sleep(100);
  expect(endlessClosed).toBe(true);
});

it('rejects with the signal\'s reason when aborted before the response', async () => {
  const fetch = mainThreadFetch();
  const controller = new AbortController();
  const pending = fetch(url('/slow'), { signal: controller.signal });
  controller.abort(new Error('changed my mind'));
  await expect(pending).rejects.toThrow('changed my mind');
});

it('stops the request when the body stream is canceled', async () => {
  const aborted: number[] = [];
  const network = lynxNetwork(bunAsLynx);
  const channel: NetworkChannel = {
    send: (request: NetworkRequest) => network.send(request),
    abort: (id) => {
      aborted.push(id);
      network.abort(id);
    },
    onResponse: (receive) => network.onResponse(receive),
  };

  const response = await createFetch(channel)(url('/endless'));
  await response.body!.cancel();
  expect(aborted).toEqual([1]);
});

it('rejects with a TypeError when the network fails', async () => {
  await expect(mainThreadFetch()('http://127.0.0.1:9/')).rejects.toThrow(TypeError);
  await expect(createFetch(noNetwork())(url('/echo'))).rejects.toThrow('no network');
});
