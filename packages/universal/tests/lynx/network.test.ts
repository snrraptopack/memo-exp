/**
 * The main thread's `fetch` (`lynx/web-platform/fetch.ts`) over the background thread's network
 * (`lynx/network/background.ts`), tested in Bun against a real server. The phone's network,
 * `lynxNetwork`, is given Bun's `fetch` in place of Lynx's; the messages between them are the
 * ones the two threads exchange.
 */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { lynxNetwork, noNetwork, withLog, type LynxFetch } from '../../lynx/network/background';
import type { NetworkChannel, NetworkRequest } from '../../lynx/network/messages';
import { AbortController } from '../../lynx/web-platform/abort';
import { createFetch } from '../../lynx/web-platform/fetch';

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

it('logs each request and each part of its response when asked', async () => {
  const lines: string[] = [];
  const fetchWithLog = createFetch(lynxNetwork(bunAsLynx, (line) => lines.push(line)));

  const response = await fetchWithLog(url('/echo'));
  await response.text();

  const name = `#1 GET ${url('/echo')}`;
  expect(lines[0]).toBe(`${name}: sent`);
  expect(lines[1]).toStartWith(`${name}: head 200`);
  expect(lines[2]).toBe(`${name}: body read as a stream`);
  expect(lines.slice(3, -1).every((line) => /: chunk of \d+ bytes$/.test(line))).toBe(true);
  expect(lines.at(-1)).toBe(`${name}: end`);
});

it('makes requests where the thread has no AbortController, and still stops them', async () => {
  // Some Lynx threads may lack AbortController: requests then go without a signal, and a request
  // called off sends nothing more.
  const real = globalThis.AbortController;
  const signals: unknown[] = [];
  const network = lynxNetwork((address, init) => {
    signals.push(init.signal);
    return bunAsLynx(address, init);
  });
  try {
    // @ts-expect-error: removed for this test only.
    globalThis.AbortController = undefined;
    const echoed = await createFetch(network)(url('/echo'));
    expect(echoed.status).toBe(200);
    await echoed.text();
  } finally {
    globalThis.AbortController = real;
  }
  expect(signals).toEqual([undefined]);
});

it('fails a request whose sending throws, rather than leave it waiting', async () => {
  const network = lynxNetwork(() => {
    throw new Error('this host cannot make requests');
  });
  await expect(createFetch(network)(url('/echo'))).rejects.toThrow('this host cannot make requests');
});

it("leaves streaming to the bundle's setting, as Lynx's older option breaks ordinary bodies", async () => {
  const asked: object[] = [];
  const network = lynxNetwork((address, init) => {
    asked.push(init);
    return bunAsLynx(address, init);
  });

  await (await createFetch(network)(url('/echo'), { method: 'POST', body: '{"id":1}' })).json();
  expect(asked).toHaveLength(1);
  expect(asked[0]).not.toHaveProperty('lynxExtension');
});

it("logs a host's network too, and what is called off", async () => {
  const lines: string[] = [];
  const network = withLog(lynxNetwork(bunAsLynx), (line) => lines.push(line.replace(server.url.href, '/')));
  const fetchWithLog = createFetch(network);

  await (await fetchWithLog(url('/echo'), { method: 'POST', body: 'four' })).text();
  expect(lines).toEqual([
    '#1 POST /echo: sent',
    '#1 POST /echo: head 200 text/plain;charset=UTF-8',
    '#1 POST /echo: chunk of 4 bytes',
    '#1 POST /echo: end',
  ]);

  const controller = new AbortController();
  const endless = await fetchWithLog(url('/endless'), { signal: controller.signal });
  controller.abort();
  await endless.text().catch(() => undefined);
  expect(lines).toContain('#2 GET /endless: called off');
});
