/** What a proxy or a CDN is told about a page and about a server function's answer. */
import { describe, expect, it } from 'bun:test';
import { createDefine, error, json, serve, type ServerMiddleware } from '../src/index';
import { createServerFunctionRoutes, type ServerRoute } from '../src/http-router';
import { compileFixture } from './parity-harness';

type Handler = () => unknown;

function application(handler: Handler, middleware: readonly ServerMiddleware[] = []) {
  const app = serve({ define: createDefine() });
  if (middleware.length > 0) app.use(...middleware);
  app.get('/own', () => ({ ok: true }));
  (app as unknown as { installServerFunctions(routes: readonly ServerRoute[]): void }).installServerFunctions(
    createServerFunctionRoutes([
      { id: 'read', path: '/_fn/read', method: 'GET', parameters: [], handler },
      { id: 'save', path: '/_fn/save', method: 'POST', parameters: [], handler },
    ]),
  );
  return (path: string, method = 'GET') => app.fetch(new Request(`https://app.test${path}`, { method }));
}

describe("a server function's answer", () => {
  it.each<[string, Handler, number]>([
    ['a value', () => ({ name: 'Ada' }), 200],
    ['text', () => 'Ada', 200],
    ['nothing', () => undefined, 204],
    ['a response', () => json({ name: 'Ada' }), 200],
    ['an error', () => error({ message: 'no' }, { status: 404 }), 404],
    ['a response whose headers cannot change', () => Response.redirect('https://app.test/next'), 302],
  ])('is kept by no one: %s', async (_name, handler, status) => {
    const call = application(handler);
    for (const response of [await call('/_fn/read'), await call('/_fn/save', 'POST'), await call('/_fn/read', 'HEAD')]) {
      expect(response.status).toBe(status);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
    }
  });

  it('keeps its body and its other headers', async () => {
    const response = await application(() => Response.redirect('https://app.test/next'))('/_fn/read');
    expect(response.headers.get('location')).toBe('https://app.test/next');
    expect(await (await application(() => ({ name: 'Ada' }))('/_fn/read')).json()).toEqual({ name: 'Ada' });
  });

  it('says what its author or a middleware says', async () => {
    const response = json([1, 2], { headers: { 'cache-control': 'public, max-age=60' } });
    expect((await application(() => response)('/_fn/read')).headers.get('cache-control')).toBe('public, max-age=60');

    const shared: ServerMiddleware = async (_context, next) => {
      const answer = await next();
      answer.headers.set('cache-control', 'public, s-maxage=10');
      return answer;
    };
    expect((await application(() => 1, [shared])('/_fn/read')).headers.get('cache-control')).toBe('public, s-maxage=10');
  });

  it("leaves the author's own routes to the author", async () => {
    expect((await application(() => 1)('/own')).headers.get('cache-control')).toBeNull();
  });
});

describe('a page', () => {
  const page = async (delivery: 'stream' | 'buffer', middleware: readonly ServerMiddleware[] = []) => {
    const fixture = await compileFixture('cache-control-page', `
      export function App() {
        return <main><h1>Your account</h1></main>;
      }
    `);
    const app = serve({ define: createDefine() });
    if (middleware.length > 0) app.use(...middleware);
    app.ssr(fixture.serverModule.App, { delivery });
    (app as unknown as { installDocumentTemplate(template: string): void }).installDocumentTemplate(
      '<!doctype html><body><!--ssr-outlet--></body>',
    );
    const response = await app.fetch(new Request('https://app.test/'));
    expect(await response.text()).toContain('Your account');
    return response.headers.get('cache-control');
  };

  it.each(['stream', 'buffer'] as const)('may stay in the browser only, for Back: %s', async (delivery) => {
    expect(await page(delivery)).toBe('private, no-cache');
  });

  it('says what a middleware says', async () => {
    expect(await page('stream', [async (_context, next) => {
      const answer = await next();
      answer.headers.set('cache-control', 'public, max-age=300');
      return answer;
    }])).toBe('public, max-age=300');
  });
});
