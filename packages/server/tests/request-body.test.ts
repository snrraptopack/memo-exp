/** How much of a request the server reads, and how a file reaches a server function. */
import { describe, expect, it, vi } from 'bun:test';
import { createDefine, serve } from '../src/index';
import { createServerFunctionRoutes, type ServerRoute } from '../src/http-router';
import { bodySizeBytes, limitBody, type BodySize } from '../src/request-body';

const KB = 1024;

function application(maxBodySize?: BodySize) {
  const ran: string[] = [];
  const onError = vi.fn(() => new Response('failed', { status: 500 }));
  const app = serve({ define: createDefine(), onError, ...(maxBodySize === undefined ? {} : { maxBodySize }) });
  app.use((_context, next) => {
    ran.push('middleware');
    return next();
  });
  app.post('/upload', async ({ request }) => ({ size: (await request.arrayBuffer()).byteLength }));
  app.post('/ignored', () => ({ ok: true }));
  (app as unknown as { installServerFunctions(routes: readonly ServerRoute[]): void }).installServerFunctions(
    createServerFunctionRoutes([
      { id: 'save', path: '/_fn/save', method: 'POST', parameters: [{ name: 'text', optional: false }], handler: (_context, text) => String(text).length },
      {
        id: 'form', path: '/_fn/form', method: 'POST', parameters: [], schemaInput: true, nativeForm: true,
        input: { '~standard': { version: 1, vendor: 'test', validate: (value: unknown) => ({ value }) } },
        async handler(_context, value) {
          const { photo, name } = value as { photo: File; name: string };
          // Not `instanceof File`: happy-dom may have replaced that global (below).
          return { name, file: typeof photo === 'object' && typeof photo.arrayBuffer === 'function', fileName: photo.name, type: photo.type, text: await photo.text() };
        },
      },
    ]),
  );
  return { app, ran, onError };
}

/** A body that does not say how large it is, and how much of it was asked for. */
function chunked(size: number) {
  const state = { sent: 0 };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.sent >= size) {
        controller.close();
        return;
      }
      state.sent += KB;
      controller.enqueue(new Uint8Array(KB).fill(120));
    },
  }, { highWaterMark: 0 });
  return { body, state };
}

const post = (path: string, body: BodyInit, headers: Record<string, string> = {}) => {
  const init: RequestInit & { duplex: 'half' } = { method: 'POST', headers, body, duplex: 'half' };
  return new Request(`https://app.test${path}`, init);
};

describe('a body over the limit', () => {
  it('is refused before any middleware when it says its size', async () => {
    const { app, ran } = application('100kb');
    const response = await app.fetch(post('/upload', 'x', { 'content-length': String(101 * KB) }));
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'request_too_large', message: 'This is larger than the 100 KB the server accepts.' });
    expect(ran).toEqual([]);
  });

  it.each(['/upload', '/_fn/save', '/_fn/form'])('is refused while it is read when it does not: %s', async (path) => {
    const { app, onError } = application('100kb');
    const { body, state } = chunked(10_000 * KB);
    const response = await app.fetch(post(path, body, path === '/_fn/form' ? { 'content-type': 'multipart/form-data; boundary=x' } : {}));
    expect(response.status).toBe(413);
    // Not read to its end, or kept.
    expect(state.sent).toBeLessThan(200 * KB);
    expect(onError).not.toHaveBeenCalled();
  });

  it('is not refused when nothing reads it', async () => {
    const { body, state } = chunked(10_000 * KB);
    expect((await application('100kb').app.fetch(post('/ignored', body))).status).toBe(200);
    expect(state.sent).toBe(0);
  });
});

it('reads a body up to the limit, whether or not it says its size', async () => {
  const { app } = application('100kb');
  expect(await (await app.fetch(post('/upload', chunked(100 * KB).body))).json()).toEqual({ size: 100 * KB });
  expect(await (await app.fetch(post('/upload', 'x'.repeat(100 * KB), { 'content-length': String(100 * KB) }))).json()).toEqual({ size: 100 * KB });
  expect(await (await app.fetch(post('/_fn/save', JSON.stringify({ text: 'hello' })))).json()).toBe(5);
});

it('allows 10 MB unless the app says otherwise, and tells Bun', async () => {
  const { app } = application();
  expect(app.maxRequestBodySize).toBe(10 * KB * KB);
  expect((await app.fetch(post('/upload', 'x', { 'content-length': String(10 * KB * KB) }))).status).toBe(200);
  expect((await app.fetch(post('/upload', 'x', { 'content-length': String(10 * KB * KB + 1) }))).status).toBe(413);
  expect(application('25mb').app.maxRequestBodySize).toBe(25 * KB * KB);
});

it('reads sizes, and refuses anything else at startup', () => {
  expect(bodySizeBytes('500kb')).toBe(500 * KB);
  expect(bodySizeBytes('1.5mb')).toBe(1.5 * KB * KB);
  expect(bodySizeBytes('2gb')).toBe(2 * KB ** 3);
  for (const size of ['', '0mb', '10', '10MB', '-1mb', 'mb', '1e3kb', 'Infinitygb', 5_000_000]) {
    expect(() => application(size as BodySize)).toThrow('maxBodySize');
  }
});

it('passes on the rest of the request, and its abort', async () => {
  const abort = new AbortController();
  const { request } = limitBody(new Request(post('/upload', chunked(KB).body, { 'x-user': 'Ada' }), { signal: abort.signal }), 100 * KB);
  expect(request.method).toBe('POST');
  expect(request.url).toBe('https://app.test/upload');
  expect(request.headers.get('x-user')).toBe('Ada');
  abort.abort();
  expect(request.signal.aborted).toBe(true);
});

it('gives a server function the file its form sent, over real HTTP', async () => {
  const { app } = application();
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => app.fetch(request) });
  // Written out rather than a `FormData`: test files that load happy-dom replace that global with
  // one Bun's `fetch` doesn't send as multipart, and Bun may run them first.
  const body = [
    '--b', 'content-disposition: form-data; name="name"', '', 'Ada',
    '--b', 'content-disposition: form-data; name="photo"; filename="me.png"', 'content-type: image/png', '', 'pixels',
    '--b--', '',
  ].join('\r\n');
  const response = await fetch(new URL('/_fn/form', server.url), {
    method: 'POST', body, headers: { 'content-type': 'multipart/form-data; boundary=b' },
  });
  const answer = await response.json();
  await server.stop(true);
  expect(answer).toEqual({ name: 'Ada', file: true, fileName: 'me.png', type: 'image/png', text: 'pixels' });
});
