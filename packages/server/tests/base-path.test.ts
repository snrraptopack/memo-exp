/**
 * An application served below a path (FINALIZE P6): the browser calls the server's own endpoints
 * below the base, and they reach the same routes as at the root.
 */
import { describe, expect, it } from 'bun:test';
import { installRouteTable } from '@auwla/router/internal';
import { createDefine, integrateApplication, renderToString, serve } from '../src/index';
import { compileFixture } from './parity-harness';
import { createServerFunctionRoutes } from '../src/http-router';
import { belowBase } from '../src/base-path';
import { isLiveSocketUpgrade, prepareLiveSocket } from '../src/live-session';

function application(base?: string) {
  const app = serve({ define: createDefine() });
  app.get('/api/feed', () => ({ feed: true }));
  integrateApplication(app, {
    routes: createServerFunctionRoutes([
      { id: 'notes', path: '/_fn/notes/get', method: 'GET', parameters: [], handler: ({ url }) => ({ path: url.pathname }) },
      { id: 'save', path: '/_fn/notes/save', method: 'POST', parameters: [{ name: 'text', optional: false }], handler: (_context, text) => ({ saved: text }) },
    ]),
    document: () => undefined,
    assets: () => undefined,
    ...(base === undefined ? {} : { base }),
  });
  return app;
}

describe('a server below a base', () => {
  it('answers its own endpoints below the base, under their own paths', async () => {
    const app = application('/app');
    const read = await app.fetch(new Request('https://app.test/app/_fn/notes/get'));
    expect(await read.json()).toEqual({ path: '/_fn/notes/get' });
    const saved = await app.fetch(new Request('https://app.test/app/_fn/notes/save', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hi' }),
    }));
    expect(await saved.json()).toEqual({ saved: 'hi' });
  });

  it('still answers them at the root', async () => {
    const app = application('/app');
    expect(await (await app.fetch(new Request('https://app.test/_fn/notes/get'))).json()).toEqual({ path: '/_fn/notes/get' });
  });

  it('matches the author\'s routes as written', async () => {
    const app = application('/app');
    expect((await app.fetch(new Request('https://app.test/api/feed'))).status).toBe(200);
    expect((await app.fetch(new Request('https://app.test/app/api/feed'))).status).toBe(404);
  });

  it('takes off only a whole base, and only from its own endpoints', () => {
    const path = (url: string) => new URL(belowBase(new Request(url), '/app').url).pathname;
    expect(path('https://app.test/app/_aw/live')).toBe('/_aw/live');
    expect(path('https://app.test/app/_aw/routed')).toBe('/_aw/routed');
    expect(path('https://app.test/apple/_fn/notes/get')).toBe('/apple/_fn/notes/get');
    expect(path('https://app.test/app/about')).toBe('/app/about');
    const untouched = new Request('https://app.test/app/about');
    expect(belowBase(untouched, '/app')).toBe(untouched);
  });

  it('opens a live session from a WebSocket handshake below the base, and behind a proxy', async () => {
    // The handshake's mark stayed on the request the base or the proxy was taken from, so
    // `/_aw/live` saw a plain GET and answered 405 (`websocket/upgrade.ts`, 2026-12-12).
    const handshake = (url: string, headers: Record<string, string> = {}) => new Request(url, {
      headers: { upgrade: 'websocket', connection: 'Upgrade', origin: 'https://app.test', ...headers },
    });
    const below = application('/app');
    expect(isLiveSocketUpgrade(handshake('https://app.test/app/_aw/live'))).toBe(true);
    const attach = await prepareLiveSocket(handshake('https://app.test/app/_aw/live'), (request) => below.fetch(request));
    expect(typeof attach).toBe('function');
    attach.cancel();

    const proxied = serve({ define: createDefine(), trustProxy: true });
    const forwarded = handshake('http://10.0.0.5:3000/_aw/live', { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'app.test' });
    const behind = await prepareLiveSocket(forwarded, (request) => proxied.fetch(request));
    expect(typeof behind).toBe('function');
    behind.cancel();
  });

  // A page outside the application's base is none of its pages. Since each render was given the
  // base (`c66a7307`), its router threw for one, and the request answered 500 with the TypeError.
  it('answers a page outside the base Not Found, and renders those below it', async () => {
    const { serverModule } = await compileFixture('base-outside', 'export function App() { return <h1>Inside</h1>; }', { routedEnvironment: 'server', base: '/demo/' });
    for (const base of ['/demo', '/demo/']) {
      const app = integrateApplication(serve({ define: createDefine() }), {
        routes: [],
        document: () => '<!doctype html><html><head></head><body><div id="root"><!--ssr-outlet--></div></body></html>',
        assets: () => undefined,
        base,
      });
      app.ssr(serverModule.App);
      for (const path of ['/', '/other', '/demonstration']) {
        expect((await app.fetch(new Request('https://app.test' + path))).status).toBe(404);
      }
      for (const path of ['/demo', '/demo/', '/demo/page']) {
        const response = await app.fetch(new Request('https://app.test' + path));
        expect(response.status).toBe(200);
        expect(await response.text()).toContain('<h1>Inside</h1>');
      }
    }
  });

  it('keeps the query', () => {
    expect(belowBase(new Request('https://app.test/app/_fn/notes/get?input=%7B%7D'), '/app').url)
      .toBe('https://app.test/_fn/notes/get?input=%7B%7D');
  });
});

// A host that mounts two applications, with one copy of the router (a Vite build keeps the framework
// packages external): each module evaluation installs its route table, and the router replayed
// the latest onto every request, so the first application's pages matched the second's routes.
describe('applications at two bases in one process', () => {
  const routes = (name: string, page: string) => `
    function Home() { return <h1>${name} home</h1>; }
    function Page() { return <h1>${name} ${page}</h1>; }
    function Missing() { return <h1>${name} missing</h1>; }
    export function App() {
      return <div><Home route="/" /><Page route="/${page}" /><Missing route="/*" /></div>;
    }
  `;

  it('each renders with its own route table', async () => {
    const first = await compileFixture('base-first', routes('First', 'about'), { routedEnvironment: 'server', base: '/first/' });
    const second = await compileFixture('base-second', routes('Second', 'team'), { routedEnvironment: 'server', base: '/second/' });
    try {
      expect(renderToString(first.serverModule.App, { url: '/first/about', basePath: '/first' })).toContain('First about');
      expect(renderToString(second.serverModule.App, { url: '/second/team', basePath: '/second' })).toContain('Second team');
      expect(renderToString(first.serverModule.App, { url: '/first/team', basePath: '/first' })).toContain('First missing');
      // A base names its table however it is spelled, as the router matches it.
      expect(renderToString(first.serverModule.App, { url: '/first/about', basePath: '/first/' })).toContain('First about');
      // No table was compiled for `/third`: no route matches, rather than another application's.
      expect(renderToString(first.serverModule.App, { url: '/third/about', basePath: '/third' })).not.toContain('<h1>');
    } finally {
      installRouteTable([]);
    }
  });
});
