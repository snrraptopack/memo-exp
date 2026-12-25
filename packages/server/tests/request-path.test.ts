/** A request's path and query, read without parsing its URL, are what the URL would give (`request-path.ts`). */
import { describe, expect, it } from 'bun:test';
import { createDefine, serve } from '../src/index';
import { requestPath, requestQuery } from '../src/request-path';

const ADDRESSES = [
  'http://app.test', 'http://app.test/', 'https://app.test/a/b', 'http://app.test:3000/a/', 'http://app.test/a//b', 'http://app.test//evil.test/x',
  'http://app.test/a/../b', 'http://app.test/a/%2e%2e/b', 'http://app.test/a/.%2E/b', 'http://app.test/a\\b\\..\\c', 'http://app.test/.well-known/x',
  'http://app.test/a?b=/../c#d', 'http://app.test/a#b?c', 'http://app.test?a=1', 'http://app.test/%zz/ü/ x"', 'http://user:pass@app.test/a?x=1&x=2&y=%20+z',
  'http://[::1]:3000/a?b', 'http://app.test/a?b?c=d', 'http://app.test/a??b=%20', 'http://app.test/a??b&&=c&d=', 'http://app.test/a/...;b/c..d',
];

describe('a request\'s path', () => {
  it.each(ADDRESSES)('%s', (address) => {
    const request = new Request(address);
    const url = new URL(request.url);
    expect(requestPath(request)).toBe(url.pathname);
    expect([...requestQuery(request)]).toEqual([...url.searchParams]);
  });

  // A host may give an address it didn't normalize. The path decides which checks run.
  it.each(['http://app.test/open/../admin', 'http://app.test/open\\..\\admin', 'app://app.test/admin'])('parses what is not normalized: %s', (address) => {
    expect(requestPath({ url: address } as Request)).toBe('/admin');
  });
});

it('keeps middleware on every spelling of its path', async () => {
  const app = serve({ define: createDefine() });
  app.use('/admin/*', () => new Response('Forbidden', { status: 403 }));
  app.get('/admin/users', () => 'secret');
  app.get('/admin/:page', () => 'secret');
  for (const path of ['/admin/users', '/open/../admin/users', '/open/%2e%2e/admin/users', '/admin//users', '/admin/users/', '/admin/users?x=/..', '/admin/other']) {
    // Twice: what runs around a static route is kept from its first request.
    for (let time = 0; time < 2; time++) expect((await app.fetch(new Request(`http://app.test${path}`))).status).toBe(403);
  }
});

it('answers 400 when the address is no URL, as a malformed Host header makes it', async () => {
  const app = serve({ define: createDefine(), trustProxy: true });
  const server = Bun.serve({ port: 0, fetch: (request) => app.fetch(request) });
  try {
    const status = await new Promise<string>((resolve) => {
      let answer = '';
      void Bun.connect({ hostname: '127.0.0.1', port: server.port!, socket: {
        open(socket) { socket.write('GET /p HTTP/1.1\r\nHost: not a host\r\nConnection: close\r\n\r\n'); },
        data(_socket, chunk) { answer += chunk.toString(); },
        close() { resolve(answer.split('\r\n')[0]!); },
      } });
    });
    expect(status).toBe('HTTP/1.1 400 Bad Request');
  } finally {
    await server.stop(true);
  }
});
