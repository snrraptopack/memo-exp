import { Agent, createServer, request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { afterEach, describe, expect, it } from 'bun:test';
import { createDocumentStream } from '../src';
import { createNodeHandler } from '../src/node';

const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(async (server) => {
    server.close();
    await once(server, 'close');
  }));
});

async function text(stream: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(stream).text();
}

describe('runtime adapters', () => {
  it('streams document framing without buffering the application body', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('<main>'));
        controller.enqueue(encoder.encode('ready</main>'));
        controller.close();
      },
    });

    await expect(text(createDocumentStream({
      prefix: '<!doctype html><body>',
      body,
      suffix: '</body>',
    }))).resolves.toBe('<!doctype html><body><main>ready</main></body>');
  });

  it('bridges Node HTTP to a streaming Web handler', async () => {
    const handler = createNodeHandler(async (request) => {
      expect(request.method).toBe('POST');
      expect(await request.text()).toBe('payload');
      return new Response('accepted', {
        status: 202,
        headers: {
          'content-type': 'text/plain',
          'x-adapter': 'node',
        },
      });
    });
    const server = createServer((request, response) => {
      void handler(request, response);
    });
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('Expected TCP server address');
    }

    const response = await fetch(`http://127.0.0.1:${address.port}/submit`, {
      method: 'POST',
      body: 'payload',
    });

    expect(response.status).toBe(202);
    expect(response.headers.get('x-adapter')).toBe('node');
    expect(await response.text()).toBe('accepted');
  });

  it.each([
    ['is not read', async (_request: Request) => {}],
    ['is read in part', async (request: Request) => {
      const reader = request.body!.getReader();
      await reader.read();
      reader.releaseLock();
    }],
    ['is cancelled', async (request: Request) => request.body!.cancel()],
  ])('answers a request whose body %s, and its next one, on the same connection', async (_name, use) => {
    const size = 8 * 1024 * 1024;
    const handler = createNodeHandler(async (request) => {
      if (request.url.endsWith('/next')) return new Response(String((await request.arrayBuffer()).byteLength));
      await use(request);
      return new Response('refused', { status: 413 });
    });
    const server = createServer((request, response) => {
      void handler(request, response);
    });
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('Expected TCP server address');

    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const send = (path: string) => new Promise<{ answer: string; port: number | undefined }>((resolve, reject) => {
      const request = httpRequest({
        agent, host: '127.0.0.1', port: address.port, path, method: 'POST', headers: { 'content-length': size },
      }, async (response) => {
        const port = request.socket?.localPort;
        let body = '';
        for await (const chunk of response) body += String(chunk);
        resolve({ answer: `${response.statusCode} ${body}`, port });
      });
      request.once('error', reject);
      request.end(Buffer.alloc(size));
    });

    const first = await send('/first');
    expect(first.answer).toBe('413 refused');
    const second = await send('/next');
    expect(second.answer).toBe(`200 ${size}`);
    expect(second.port).toBe(first.port);
    agent.destroy();
  });

  it('tells the reader of a body whose client went away', async () => {
    const failed = Promise.withResolvers<unknown>();
    const handler = createNodeHandler(async (request) => {
      failed.resolve(await request.text().then(() => 'read', (error: unknown) => error));
      return new Response();
    });
    const server = createServer((request, response) => {
      void handler(request, response);
    });
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('Expected TCP server address');
    const request = httpRequest({ host: '127.0.0.1', port: address.port, method: 'POST', headers: { 'content-length': 100 } });
    request.once('error', () => {});
    request.write('part');
    await once(server, 'request');
    request.destroy();
    expect(await failed.promise).toBeInstanceOf(Error);
  });

  // `@auwla/server` leaves a response's text on it (`json-check.ts`), under this symbol.
  it('sends an answer whose text is known with its length, and any other as it streams', async () => {
    const known = (text: string, init?: ResponseInit) =>
      Object.defineProperty(new Response(text, init), Symbol.for('auwla:body-text'), { value: text });
    const answers: Record<string, () => Response | Promise<Response>> = {
      '/known': () => known('{"café":1}', { status: 201, headers: { 'content-type': 'application/json' } }),
      '/empty': () => known(''),
      '/copy': () => new Response(known('first').body, { headers: { 'x-copy': '1' } }),
      '/read': async () => {
        const response = known('first');
        await response.text();
        return response;
      },
      '/head': () => new Response(null, known('first')),
    };
    const server = createServer((request, response) => {
      void createNodeHandler(async (asked) => answers[new URL(asked.url).pathname]!())(request, response).catch(() => response.end('failed'));
    });
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('Expected TCP server address');
    const get = async (path: string) => {
      const response = await fetch(`http://127.0.0.1:${address.port}${path}`);
      return [response.status, response.headers.get('content-length'), await response.text()];
    };

    expect(await get('/known')).toEqual([201, '11', '{"café":1}']);
    expect(await get('/empty')).toEqual([200, '0', '']);
    expect(await get('/copy')).toEqual([200, null, 'first']);
    expect((await get('/read'))[2]).not.toBe('first');
    expect((await get('/head'))[2]).toBe('');
  });

  it('ignores forwarded protocol unless proxy trust is enabled', async () => {
    const echo = async (request: Request) => new Response(request.url);
    const untrusted = createNodeHandler(echo);
    const trusted = createNodeHandler(echo, { trustProxy: true });
    const server = createServer((request, response) => {
      void (request.url === '/trusted' ? trusted : untrusted)(request, response);
    });
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('Expected TCP server address');
    }
    const base = `http://127.0.0.1:${address.port}`;
    const headers = { 'x-forwarded-proto': 'https' };

    expect(await (await fetch(`${base}/untrusted`, { headers })).text())
      .toBe(`${base}/untrusted`);
    expect(await (await fetch(`${base}/trusted`, { headers })).text())
      .toBe(`https://127.0.0.1:${address.port}/trusted`);
  });
});
