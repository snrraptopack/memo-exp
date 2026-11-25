/** What another website's page can make a signed-in user's browser do here (`request-origin.ts`). */
import { describe, expect, it } from 'bun:test';
import { createDefine, serve } from '../src/index';
import { createServerFunctionRoutes, createServerRouter, type ServerRoute } from '../src/http-router';
import { trustedOriginSet } from '../src/request-origin';
import { prepareSocket } from '../src/websocket/upgrade';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

function application(trustedOrigins?: readonly string[]) {
  const ran: string[] = [];
  const app = serve({ define: createDefine(), ...(trustedOrigins === undefined ? {} : { trustedOrigins }) });
  app.use((_context, next) => {
    ran.push('middleware');
    return next();
  });
  app.post('/webhook', () => {
    ran.push('webhook');
    return { ok: true };
  });
  (app as unknown as { installServerFunctions(routes: readonly ServerRoute[]): void }).installServerFunctions([
    ...createServerFunctionRoutes((['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const).map((method) => ({
      id: method,
      path: `/_fn/${method.toLowerCase()}` as const,
      method,
      parameters: [],
      handler() {
        ran.push(method);
        return { ran: true };
      },
    }))),
    {
      method: 'POST',
      path: '/_memoized/routed',
      handler() {
        ran.push('routed');
        return { ran: true };
      },
    },
  ]);

  const call = async (method: Method, headers: Record<string, string>, path = `/_fn/${method.toLowerCase()}`) => {
    ran.length = 0;
    const response = await app.fetch(new Request(`https://app.test${path}`, {
      method,
      headers: { cookie: 'session=ada', ...headers },
      ...(method === 'GET' ? {} : { body: '{}' }),
    }));
    return response.status;
  };
  return { call, ran };
}

const CROSS_SITE = { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example', 'content-type': 'text/plain' };

describe("a call from another website's page", () => {
  it.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)('is refused before any middleware: %s', async (method) => {
    const { call, ran } = application();
    expect(await call(method, CROSS_SITE)).toBe(403);
    expect(ran).toEqual([]);
  });

  it("is refused for another app's subdomain, and for a browser that only sends Origin", async () => {
    const { call, ran } = application();
    expect(await call('POST', { 'sec-fetch-site': 'same-site', origin: 'https://blog.app.test' })).toBe(403);
    expect(await call('POST', { origin: 'https://evil.example' })).toBe(403);
    // A sandboxed frame.
    expect(await call('POST', { origin: 'null' })).toBe(403);
    expect(ran).toEqual([]);
  });

  it('is refused where the browser asks for $routed work', async () => {
    const { call, ran } = application();
    expect(await call('POST', CROSS_SITE, '/_memoized/routed')).toBe(403);
    expect(ran).toEqual([]);
    expect(await call('POST', { 'sec-fetch-site': 'same-origin' }, '/_memoized/routed')).toBe(200);
  });

  it('tells the author what to do about it', async () => {
    const app = serve({ define: createDefine() });
    (app as unknown as { installServerFunctions(routes: readonly ServerRoute[]): void }).installServerFunctions(
      createServerFunctionRoutes([{ id: 'save', path: '/_fn/save', method: 'POST', parameters: [], handler: () => 1 }]),
    );
    const response = await app.fetch(new Request('https://app.test/_fn/save', { method: 'POST', headers: CROSS_SITE }));
    expect(await response.text()).toContain('trustedOrigins');
  });

  it('reaches a get, whose answer it cannot read, and a route of the author', async () => {
    const { call, ran } = application();
    expect(await call('GET', CROSS_SITE)).toBe(200);
    expect(ran).toEqual(['middleware', 'GET']);
    expect(await call('POST', CROSS_SITE, '/webhook')).toBe(200);
    expect(ran).toEqual(['middleware', 'webhook']);
  });
});

it("accepts the app's own pages, and calls that are not from a page", async () => {
  const { call, ran } = application();
  expect(await call('POST', { 'sec-fetch-site': 'same-origin', origin: 'https://app.test' })).toBe(200);
  expect(await call('POST', { origin: 'https://app.test' })).toBe(200);
  expect(await call('POST', {})).toBe(200);
  expect(ran).toEqual(['middleware', 'POST']);
});

describe('trustedOrigins', () => {
  it('lets the pages it names call, though their site differs, and no others', async () => {
    const { call } = application(['https://admin.app.test', 'https://partner.example:8443']);
    expect(await call('POST', { 'sec-fetch-site': 'same-site', origin: 'https://admin.app.test' })).toBe(200);
    expect(await call('DELETE', { 'sec-fetch-site': 'cross-site', origin: 'https://partner.example:8443' })).toBe(200);
    expect(await call('POST', { 'sec-fetch-site': 'cross-site', origin: 'https://partner.example' })).toBe(403);
    // Another scheme is another origin.
    expect(await call('POST', { 'sec-fetch-site': 'cross-site', origin: 'http://admin.app.test' })).toBe(403);
    expect(await call('POST', { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' })).toBe(403);
  });

  it.each(['admin.app.test', 'https://admin.app.test/', 'https://admin.app.test/path', '*', ''])('refuses what is not an origin, at startup: %s', (origin) => {
    expect(() => serve({ define: createDefine(), trustedOrigins: [origin] })).toThrow('must be an origin only');
  });

  it('covers the live session and WebSockets too', async () => {
    const router = createServerRouter({
      trustedOrigins: trustedOriginSet(['https://admin.app.test']),
      routes: createServerFunctionRoutes([
        {
          id: 'notes', path: '/_fn/notes', method: 'GET', parameters: [],
          live: () => ['notes'],
          handler: () => 1,
        },
        {
          id: 'chat', path: '/_fn/chat', method: 'WEBSOCKET', parameters: [],
          live: () => ['chat'],
          handler: () => ({ message: () => undefined }),
        },
      ]),
    });
    const live = async (origin: string) => {
      const response = await router.fetch(new Request('https://app.test/_memoized/live', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-mmd-multiplex': '1', 'sec-fetch-site': 'same-site', origin },
        body: JSON.stringify({ version: 1, revision: 1, unsubscribe: [], subscribe: [{ id: 'one', url: '/_fn/notes', page: false }] }),
      }));
      await response.body?.cancel();
      return response.status;
    };
    expect(await live('https://admin.app.test')).toBe(200);
    expect(await live('https://blog.app.test')).toBe(403);

    const socket = (origin: string) => prepareSocket(
      new Request('https://app.test/_fn/chat?args=%7B%7D', { headers: { upgrade: 'websocket', 'sec-fetch-site': 'same-site', origin } }),
      (request) => router.fetch(request),
    ).then(() => 'opened', (refused: Response) => refused.status);
    expect(await socket('https://admin.app.test')).toBe('opened');
    expect(await socket('https://blog.app.test')).toBe(403);
  });
});
