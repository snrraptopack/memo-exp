import { waitFor } from '../../../test-support/helpers';
// Runs with Bun globals; no DOM preload.
import { describe, expect, it, vi } from 'bun:test';
import {
  createDefine,
  serve,
  type ServerMiddleware,
} from '../src/index';
import {
  createServerFunctionRoutes,
  invokeRoutedPreparation,
  type ServerRoute,
} from '../src/http-router';
import { compileFixture } from './parity-harness';

interface InstallableApplication<
  TLocals extends object = Record<string, never>,
  TPlatform = unknown,
  TServices extends object = Record<string, never>,
> {
  installServerFunctions(
    routes: readonly ServerRoute<TLocals, TPlatform, TServices>[],
  ): void;
  installDocumentTemplate(template: string): void;
}

function internals<
  TLocals extends object,
  TPlatform,
  TServices extends object = Record<string, never>,
>(
  app: object,
): InstallableApplication<TLocals, TPlatform, TServices> {
  return app as InstallableApplication<TLocals, TPlatform, TServices>;
}

describe('serve', () => {
  it('dispatches server-backed preparation fetches in memory with isolated state', async () => {
    const fixture = await compileFixture('serve-routed-fetch', `
      import { $fetch } from '@auwla/data';
      export function App() {
        const page = $routed(({ state, routeState }) => {
          const me = $fetch('/api/me');
          const other = $fetch('/api/other');
          routeState.me = me;
          routeState.other = other;
          return { name: me.name, other: other.name, user: state.user };
        });
        return <main route="/"><h1>{page.name}/{page.other}</h1></main>;
      }
    `, { routedEnvironment: 'server' });
    type State = { user: string; visits: number; path: string };
    const states = new Map<string, State[]>();
    const define = createDefine<State>();
    const app = serve({
      define,
      state: request => {
        const user = request.headers.get('authorization') ?? 'anonymous';
        const state = { user, visits: 0, path: new URL(request.url).pathname };
        const owned = states.get(user) ?? [];
        owned.push(state);
        states.set(user, owned);
        return state;
      },
    });
    app.use((context, next) => { context.state.visits++; return next(); });
    app.get('/api/me', ({ state, request }) => ({ name: state.user + ':' + request.headers.get('cookie') }));
    app.get('/api/other', ({ state }) => ({ name: state.user + ':other' }));
    app.post('/_aw/routed', async context => invokeRoutedPreparation(await context.request.json(), context));
    app.ssr(fixture.serverModule.App);
    internals(app).installDocumentTemplate('<!doctype html><body><!--ssr-outlet--></body>');
    const responses = await Promise.all(['Ada', 'Grace'].map(user => app.fetch(new Request('https://app.test/_aw/routed', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: user, cookie: `sid=${user}` },
      body: JSON.stringify({ id: './serve-routed-fetch.tsx#routed:App:0', href: '/', params: {} }),
    })).then(response => response.json())));
    expect(responses).toEqual(['Ada', 'Grace'].map(user => ({
      kind: 'data', data: { name: `${user}:sid=${user}`, other: `${user}:other`, user },
      state: { me: { name: `${user}:sid=${user}` }, other: { name: `${user}:other` } },
    })));
    const response = await app.fetch(new Request('https://app.test/', { headers: { authorization: 'SSR', cookie: 'sid=SSR' } }));
    expect(await response.text()).toContain('<h1>SSR:sid=SSR/SSR:other</h1>');
    for (const user of ['Ada', 'Grace', 'SSR']) {
      const owned = states.get(user)!;
      const outerPath = user === 'SSR' ? '/' : '/_aw/routed';
      expect(owned.map(state => state.path).sort()).toEqual([outerPath, '/api/me', '/api/other'].sort());
      expect(new Set(owned).size).toBe(3);
      expect(owned.every(state => state.visits === 1)).toBe(true);
    }
  });

  it('composes typed routes, request context, and middleware in declaration order', async () => {
    type Locals = { requestId: string; user?: string };
    type Platform = { region: string };
    const events: string[] = [];
    const logger: ServerMiddleware<Locals, Platform> = async (context, next) => {
      events.push(`global:before:${context.state.requestId}`);
      const response = await next();
      events.push(`global:after:${response.status}`);
      return response;
    };
    const api: ServerMiddleware<Locals, Platform> = async (_context, next) => {
      events.push('api:before');
      const response = await next();
      events.push('api:after');
      return response;
    };
    const local: ServerMiddleware<Locals, Platform> = (context, next) => {
      context.state.user = 'Ada';
      events.push('local');
      return next();
    };

    const app = serve<Locals, Platform>({
      define: createDefine<Locals, Platform>(),
      state: () => ({ requestId: 'request-1' }),
      platform: () => ({ region: 'local' }),
    });
    app.use(logger);
    app.use('/api/*', api);
    app.get('/api/stories/:id', local, (context) => {
      return {
        id: context.params.id,
        requestId: context.state.requestId,
        user: context.state.user,
        region: context.platform?.region,
      };
    });

    const response = await app.fetch(
      new Request('https://app.test/api/stories/42'),
    );
    await expect(response.json()).resolves.toEqual({
      id: '42',
      requestId: 'request-1',
      user: 'Ada',
      region: 'local',
    });
    expect(events).toEqual([
      'global:before:request-1',
      'api:before',
      'local',
      'api:after',
      'global:after:200',
    ]);
  });

  it('registers every supported HTTP verb through its named method', async () => {
    const app = serve({ define: createDefine() });

    expect(app.get('/verbs', () => 'GET')).toBe(app);
    expect(app.post('/verbs', () => 'POST')).toBe(app);
    expect(app.put('/verbs', () => 'PUT')).toBe(app);
    expect(app.patch('/verbs', () => 'PATCH')).toBe(app);
    expect(app.delete('/verbs', () => 'DELETE')).toBe(app);
    expect(app.head('/verbs', () => new Response(null, {
      headers: { 'x-route-method': 'HEAD' },
    }))).toBe(app);
    expect(app.options('/verbs', () => 'OPTIONS')).toBe(app);

    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      const response = await app.fetch(new Request('https://app.test/verbs', {
        method,
      }));
      expect(await response.text()).toBe(method);
    }

    const head = await app.fetch(new Request('https://app.test/verbs', {
      method: 'HEAD',
    }));
    expect(head.headers.get('x-route-method')).toBe('HEAD');
    expect(await head.text()).toBe('');
  });

  it('installs generated server functions into the same request pipeline', async () => {
    type Locals = { requestId: string };
    const app = serve<Locals>({
      define: createDefine<Locals>(),
      state: () => ({ requestId: 'request-7' }),
    });
    const serverFunctions = createServerFunctionRoutes<Locals>([{
      id: 'stories/getStory',
      method: 'GET',
      path: '/_fn/stories/getStory',
      parameters: [{ name: 'id', optional: false, queryKind: 'number' }],
      handler: (context, id) => ({
        id,
        title: `Story ${String(id)}`,
        requestId: context.state.requestId,
      }),
    }]);
    internals<Locals, unknown>(app).installServerFunctions(serverFunctions);

    const response = await app.fetch(new Request(
      'https://app.test/_fn/stories/getStory?id=7',
    ));
    await expect(response.json()).resolves.toEqual({
      id: 7,
      title: 'Story 7',
      requestId: 'request-7',
    });
  });

  it('initializes typed application services once and shares them across requests', async () => {
    type Locals = { requestId: string };
    type Services = {
      database: { readonly name: string };
    };
    const createServices = vi.fn(async () => ({ name: 'stories' }));
    const define = createDefine<Locals, unknown, Services>();
    define.service('database', createServices);
    const app = serve<Locals, unknown, Services>({
      define,
      state: () => ({ requestId: crypto.randomUUID() }),
    });
    app.get('/api/service', context => ({
      database: context.services.database.name,
      activeDatabase: context.services.database.name,
    }));

    const responses = await Promise.all([
      app.fetch(new Request('https://app.test/api/service')),
      app.fetch(new Request('https://app.test/api/service')),
    ]);

    await expect(Promise.all(responses.map(response => response.json())))
      .resolves.toEqual([
        { database: 'stories', activeDatabase: 'stories' },
        { database: 'stories', activeDatabase: 'stories' },
      ]);
    expect(createServices).toHaveBeenCalledTimes(1);
  });

  it('renders a global SSR root and path-scoped roots through one application', async () => {
    const global = await compileFixture('serve-global', `
      export function App() {
        return <main><h1>Global</h1></main>;
      }
    `);
    const reports = await compileFixture('serve-reports', `
      export function Reports() {
        return <main><h1>Reports</h1></main>;
      }
    `, {}, 'Reports');
    const app = serve({ define: createDefine() });
    app.ssr(global.serverModule.App);
    app.ssr('/reports/*', reports.serverModule.Reports);
    internals(app).installDocumentTemplate(
      '<!doctype html><body><!--ssr-outlet--></body>',
    );

    const globalResponse = await app.fetch(
      new Request('https://app.test/dashboard'),
    );
    expect(await globalResponse.text()).toContain('<h1>Global</h1>');

    const reportsResponse = await app.fetch(
      new Request('https://app.test/reports/weekly'),
    );
    expect(await reportsResponse.text()).toContain('<h1>Reports</h1>');
  });

  it('prepares routed data with request state and application services before SSR', async () => {
    type Locals = { user: string | null };
    type Services = {
      reports: { find(id: string): { title: string } };
    };
    const fixture = await compileFixture('serve-routed', `
      import { $routed, redirectRoute } from '@auwla/router';

      export function Reports() {
        const page = $routed(({ routeState, params, state, services }) => {
          if (!state.user) return redirectRoute('/login');
          routeState.visits = Number(routeState.visits ?? 0) + 1;
          const report = services.reports.find(params.id);
          return { title: report.title, user: state.user, visits: routeState.visits };
        });
        return (
          <main route="/reports/:id">
            <h1>{page.title}</h1>
            <p>{page.user}: {page.visits}</p>
          </main>
        );
      }
    `, { routedEnvironment: 'server' }, 'Reports');
    const define = createDefine<Locals, unknown, Services>();
    define.service('reports', () => ({
      find: (id: string) => ({ title: `Report ${id}` }),
    }));
    const app = serve<Locals, unknown, Services>({
      define,
      state: request => ({
        user: request.headers.get('authorization'),
      }),
    });
    app.ssr(fixture.serverModule.Reports);
    internals(app).installDocumentTemplate(
      '<!doctype html><body><!--ssr-outlet--></body>',
    );

    const response = await app.fetch(new Request(
      'https://app.test/reports/42',
      { headers: { authorization: 'Ada' } },
    ));
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<h1>Report 42</h1>');
    expect(html).toContain('<p>Ada: 1</p>');
    expect(html).toContain('"state":{"visits":1}');

    const redirected = await app.fetch(
      new Request('https://app.test/reports/42'),
    );
    expect(redirected.status).toBe(302);
    expect(redirected.headers.get('location')).toBe('https://app.test/login');
  });

  it('forwards the page request credentials to in-memory $fetch like a browser would', async () => {
    const fixture = await compileFixture('serve-credentials', `
      import { $fetch } from '@auwla/data';
      export function App() {
        const me = $fetch('/api/me');
        const localized = $fetch('/api/whoami', { headers: { 'accept-language': 'de' } });
        return <main><p>{me.name}</p><p>{localized.name}</p></main>;
      }
    `);
    const seen: string[] = [];
    const app = serve({ define: createDefine() });
    app.use('/api', (context, next) => {
      seen.push(`${context.url.pathname}:${context.request.headers.get('cookie') ?? 'none'}`);
      return next();
    });
    app.get('/api/me', context => {
      const cookie = context.request.headers.get('cookie');
      return cookie === 'sid=abc'
        ? { name: `Ada (${context.request.headers.get('accept-language')})` }
        : new Response('unauthorized', { status: 401 });
    });
    app.get('/api/whoami', context => ({
      name: `${context.request.headers.get('cookie')}/${context.request.headers.get('accept-language')}`,
    }));
    app.ssr(fixture.serverModule.App, { delivery: 'buffer', markers: false });
    internals(app).installDocumentTemplate(
      '<!doctype html><body><!--ssr-outlet--></body>',
    );

    const response = await app.fetch(new Request('https://app.test/', {
      headers: { cookie: 'sid=abc', 'accept-language': 'fr' },
    }));
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<p>Ada (fr)</p>');
    expect(html).toContain('<p>sid=abc/de</p>');
    expect(seen.sort()).toEqual(['/api/me:sid=abc', '/api/whoami:sid=abc']);
  });

  it('keeps route preparation redirects on the application origin', async () => {
    const fixture = await compileFixture('serve-redirect-origin', `
      import { $routed, redirectRoute } from '@auwla/router';

      export function Login() {
        const page = $routed(({ query }) => redirectRoute(query.get('next') ?? 'welcome'));
        return <main route="/account/login"><h1>{String(page)}</h1></main>;
      }
    `, { routedEnvironment: 'server' }, 'Login');
    const app = serve({ define: createDefine() });
    app.ssr(fixture.serverModule.Login);
    internals(app).installDocumentTemplate(
      '<!doctype html><body><!--ssr-outlet--></body>',
    );
    const visit = (search: string) =>
      app.fetch(new Request(`https://app.test/account/login${search}`));

    const local = await visit('?next=/dashboard');
    expect(local.status).toBe(302);
    expect(local.headers.get('location')).toBe('https://app.test/dashboard');

    const relative = await visit('');
    expect(relative.headers.get('location')).toBe('https://app.test/account/login/welcome');

    for (const next of ['https://evil.test/phish', '//evil.test/phish']) {
      const response = await visit(`?next=${encodeURIComponent(next)}`);
      expect(response.status).toBe(500);
      expect(response.headers.get('location')).toBeNull();
    }
  });

  it('streams pending regions through serve() with a per-request CSP nonce', async () => {
    const fixture = await compileFixture('serve-region-stream', `
      import { $fetch, Group } from '@auwla/data';
      function Skeleton() {
        return <i class="skeleton">Loading</i>;
      }
      export function App() {
        const feed = $fetch('/api/feed');
        return <main><Group pending={Skeleton}><p id="feed">{feed.title}</p></Group></main>;
      }
    `);
    const outcomes: string[] = [];
    const app = serve({
      define: createDefine(),
      onRender: report => outcomes.push(report.outcome),
    });
    app.get('/api/feed', async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
      return { title: 'Fresh' };
    });
    app.ssr(fixture.serverModule.App, {
      mode: 'stream',
      nonce: request => request.headers.get('x-nonce') ?? undefined,
    });
    internals(app).installDocumentTemplate(
      '<!doctype html><body><div id="app"><!--ssr-outlet--></div></body>',
    );

    const response = await app.fetch(new Request('https://app.test/', {
      headers: { 'x-nonce': 'n0nce' },
    }));
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const chunks: string[] = [];
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      chunks.push(decoder.decode(read.value));
    }
    const html = chunks.join('');

    expect(response.status).toBe(200);
    expect(chunks.findIndex(chunk => chunk.includes('class="skeleton"')))
      .toBeLessThan(chunks.findIndex(chunk => chunk.includes('Fresh')));
    expect(html).toContain('<template data-aw-region=');
    const inlineScripts = html.match(/<script(?! type=)[^>]*>/g) ?? [];
    expect(inlineScripts.length).toBeGreaterThan(1);
    expect(inlineScripts.every(tag => tag === '<script nonce="n0nce">')).toBe(true);
    expect(html.endsWith('</div></body>')).toBe(true);
    await waitFor(() => expect(outcomes).toEqual(['complete']));
  });

  it('streams a region inside an svg so its template parses it as svg', async () => {
    // A `<g>` parsed bare in a `<template>` is an HTML element, which draws nothing: the settled
    // circle stopped drawing (a review of `fb3e5f2d`).
    const fixture = await compileFixture('serve-svg-region-stream', `
      import { $fetch, Group } from '@auwla/data';
      function Spinner() {
        return <circle r="1" />;
      }
      export function App() {
        const shape = $fetch('/api/shape');
        return <main><svg><Group pending={Spinner}><g><circle r={shape.r} /></g></Group></svg></main>;
      }
    `);
    const app = serve({ define: createDefine() });
    app.get('/api/shape', async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
      return { r: 5 };
    });
    app.ssr(fixture.serverModule.App, { mode: 'stream' });
    internals(app).installDocumentTemplate('<!doctype html><body><div id="app"><!--ssr-outlet--></div></body>');

    const html = await (await app.fetch(new Request('https://app.test/'))).text();
    const sent = [...html.matchAll(/<template data-aw-region="[^"]*">([\s\S]*?)<\/template>/g)].map((match) => match[1]!);
    // The circle is the part that waited, so it is the region that settled; it comes inside an `<svg>`.
    expect(sent).toEqual(['<svg><!--[1r0v:1v:0--><circle r="5"></circle></svg>']);
    // Until then the group's own circle is in its place. The waiting one was sent before 2026-12-26,
    // with `r="[object Object]"`.
    expect(html.slice(0, html.indexOf('<script'))).toMatch(/<svg>(?:<!--[^>]*-->)*<g>(?:<!--[^>]*-->)*<circle r="1"><\/circle>/);
    expect(html).not.toContain('[object');
  });

  it('streams a `<tbody>` the program made under the number its marker carries', async () => {
    // The marker is `<!--[N^-->` (`madeWrapperMark`), so a region sent as `[N` matched none and the
    // table stayed loading (a review of `2a05c3dc`).
    const fixture = await compileFixture('serve-tbody-region-stream', `
      import { $fetch, Group } from '@auwla/data';
      function Spinner() {
        return <tbody><tr><td>Loading</td></tr></tbody>;
      }
      export function App() {
        const row = $fetch('/api/row');
        return <table><Group pending={Spinner}><tbody><tr><td>{row.label}</td></tr></tbody></Group></table>;
      }
    `);
    const app = serve({ define: createDefine() });
    app.get('/api/row', async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
      return { label: 'Ready' };
    });
    app.ssr(fixture.serverModule.App, { mode: 'stream' });
    internals(app).installDocumentTemplate('<!doctype html><body><div id="app"><!--ssr-outlet--></div></body>');

    const html = await (await app.fetch(new Request('https://app.test/'))).text();
    const markers = [...html.matchAll(/<!--(\[[^-]*)-->/g)].map((match) => match[1]!);
    const sent = [...html.matchAll(/<template data-aw-region="([^"]*)">([\s\S]*?)<\/template>/g)].map((match) => [match[1]!, match[2]!]);
    expect(sent).toEqual([['[1r0v:0^', '<!--[1r0v:0^--><tbody><tr><td>Ready</td></tr></tbody>']]);
    // The shell holds the marker the region names.
    expect(markers).toContain('[1r0v:0^');
  });

  it('preserves caller headers when SSR $fetch calls an external origin', async () => {
    const fixture = await compileFixture('serve-external-auth-header', `
      import { $fetch } from '@auwla/data';
      export function App() {
        const me = $fetch<{ user: string }>('https://api.example.com/me', {
          headers: { authorization: 'Bearer secret' },
        });
        return <main>{me.user}</main>;
      }
    `);
    const seenHeaders: Array<string | null> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      seenHeaders.push(request.headers.get('authorization'));
      return Response.json({ user: 'ada' });
    }) as typeof globalThis.fetch;
    try {
      const app = serve({ define: createDefine() });
      app.ssr(fixture.serverModule.App);
      internals(app).installDocumentTemplate('<!doctype html><body><div id="app"><!--ssr-outlet--></div></body>');

      const response = await app.fetch(new Request('https://app.test/'));
      const html = await response.text();
      expect(response.status).toBe(200);
      expect(seenHeaders).toEqual(['Bearer secret']);
      expect(html).toContain('ada');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('rejects duplicate SSR fallbacks and ambiguous scoped registrations', () => {
    const app = serve({ define: createDefine() });
    const component = vi.fn();
    app.ssr(component);
    expect(() => app.ssr(component)).toThrow('fallback is already registered');

    app.ssr('/stories/:id', component);
    expect(() => app.ssr('/stories/:slug', component)).toThrow(
      'Ambiguous routes',
    );
  });
});
