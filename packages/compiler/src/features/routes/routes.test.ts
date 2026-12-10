/**
 * Route lowering on its own (`features/routes/`): the code it gives a module, and the mistakes it
 * reports. Behaviour is compared with the reference in `tests/cases/routes.test.ts`.
 */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';

const compile = (source: string, modules: Record<string, string> = {}) => compileModules({ ...modules, './App.tsx': source }, {});

describe('what a program with routes compiles to', () => {
  it('emits destination markers only when a scroll wrapper is imported', () => {
    const app = `export function App() { return <main><article route="/docs">Docs</article></main>; }`;
    expect(compile(app)['./App.tsx']).not.toContain('scrollRoute');

    const output = compile(`
      import { ScrollRestoration as Restore } from '@auwla/router';
      export function App() {
        return <Restore policy="top"><main><article route="/docs">Docs</article></main></Restore>;
      }
    `)['./App.tsx'];
    expect(output).toContain('scrollRoute');
    expect(output).toContain('pattern: "/docs"');

    const namespace = compile(`
      import * as Router from '@auwla/router';
      export function App() {
        return <Router.ScrollRestoration policy="top"><main route="/">Home</main></Router.ScrollRestoration>;
      }
    `)['./App.tsx'];
    expect(namespace).toContain('scrollRoute');
  });

  it('installs one route table, in the module of the component nothing calls', () => {
    const output = compile(
      `import { Docs } from './docs'; export function App() { return <main route="/"><Docs /></main>; }`,
      { './docs.tsx': `export function Docs() { return <p route="/intro">Intro</p>; }` },
    );
    expect(output['./App.tsx']!.match(/installRouteTable\(/g)).toHaveLength(1);
    expect(output['./docs.tsx']).not.toContain('installRouteTable(');
    // The nested route is an instance under the outer one, whose `/` adds nothing to its pattern.
    expect(output['./App.tsx']).toContain('pattern: "/intro", chain: [0, 1]');
  });

  it('leaves out of the table what the router tells from the rest, which every first page holds', () => {
    const output = compile(`
      function Docs() { return <p route="/:page">Intro</p>; }
      export function App() { return <main><b route="/">Home</b><section route="/docs/:part"><Docs /></section></main>; }`)['./App.tsx']!;
    // A route inside no other: its full pattern is its own, and its chain is itself. Parameters
    // the router reads from the pattern (`installRouteTable`, `router/src/internal.ts`).
    expect(output).toContain('{ id: "./App.tsx#route:App/b:%2F", pattern: "/" }');
    expect(output).toContain('{ id: "./App.tsx#route:App/section:%2Fdocs%2F%3Apart", pattern: "/docs/:part" }');
    expect(output).toContain('pattern: "/:page", fullPattern: "/docs/:part/:page", chain: [1, 2]');
    expect(output).not.toContain('ownParamNames');
  });

  it('knows a component\'s only route context, so it passes none', () => {
    const output = compile(`
      function Docs() { return <p route="/intro">Intro</p>; }
      export function App() { return <main><section route="/docs"><Docs /></section></main>; }`)['./App.tsx']!;
    expect(output).not.toContain('route:context');
    expect(output).toContain('fullPattern: "/docs/intro"');
  });

  it('passes the context to a component rendered in several', () => {
    const output = compile(`
      function Tabs() { return <b route="/x">X</b>; }
      export function App() { return <main><i route="/a"><Tabs /></i><i route="/b"><Tabs /></i></main>; }`)['./App.tsx']!;
    expect(output).toContain('route:context');
    expect(output).toContain('fullPattern: "/a/x"');
    expect(output).toContain('fullPattern: "/b/x"');
  });

  it('below a base, writes it in front of links and mounts the table there', () => {
    // Behaviour is the router's (`packages/router/tests/base-path.test.ts`): a base set in one
    // test would stay for every later one in this process.
    const source = `export function App(props) {
      return <main route="/">
        <p route="/about">A</p><p route="/item/:id">I</p>
        <a route-to="/">Home</a><a route-to="/about">About</a>
        <a route-to={{ path: '/item/:id', params: { id: props.id } }}>Item</a>
      </main>;
    }`;
    for (const base of ['/app/', '/app']) {
      const output = compileModules({ './App.tsx': source }, { base })['./App.tsx']!;
      expect(output).toContain('["href", "/app"]');
      expect(output).toContain('["href", "/app/about"]');
      expect(output).toMatch(/"\/app" \+ [\w$]*buildRoutePath[\w$]*\("\/item\/:id"/);
      expect(output).toMatch(/installRouteTable[\w$]*\(\[.*\], "\/app"\);/s);
    }
    // No base, or `/`: the output is what it always was.
    const plain = compileModules({ './App.tsx': source }, {})['./App.tsx']!;
    expect(compileModules({ './App.tsx': source }, { base: '/' })['./App.tsx']).toBe(plain);
    expect(plain).not.toContain('/app');
  });

  it('refuses a base a route cannot be read below', () => {
    const source = 'export function App() { return <main route="/"><a route-to="/">Home</a></main>; }';
    for (const base of ['./', 'https://cdn.example/app/', '/:tenant/', '/app?x']) {
      expect(() => compileModules({ './App.tsx': source }, { base }))
        .toThrow(`auwla: The \`base\` option '${base}' isn't a plain path (./App.tsx)`);
    }
    expect(() => compileModules({ './App.tsx': source }, { base: './' })).toThrow([
      'Fix: Set `base` to a path starting with \'/\', with no parameters (\':id\', \'*\'), query or hash.',
      '  Not like this: base: \'./\'',
      '  Like this:     base: \'/app/\'',
      '',
      '[AW-R017] docs-next/reference/errors.md#aw-r017',
    ].join('\n'));
  });

  it('turns route-to into an href, and leaves no route attributes', () => {
    const output = compile(`export function App() { return <main><p route="/about">A</p><a route-to="/about">About</a></main>; }`)['./App.tsx']!;
    expect(output).toContain('"/about"');
    expect(output).not.toMatch(/route-to|"route"/);
  });

  // FINALIZE D7: a not-found page answers 404, which a wildcard alone can't say (`/docs/*` is a page).
  it('puts route-status in the table for the server, never on the element or in props', () => {
    const output = compile(`
      function NotFound(props) { return <p>{Object.keys(props).join()}</p>; }
      export function App() { return <main route="/"><p route="/docs/*">Docs</p><NotFound route="/*" route-status={404} /></main>; }`)['./App.tsx']!;
    expect(output).toContain('status: 404');
    expect(output.match(/status: /g)).toHaveLength(1);
    expect(output).not.toContain('route-status');
  });
});

describe('route mistakes are compile errors', () => {
  /** The message's first line (what, at its place), a Why and a Fix, and its code at the end. */
  const expectExplained = (run: () => unknown, what: string, code: string) => {
    let message = '';
    try {
      run();
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toStartWith(`auwla: ${what}\n`);
    expect(message).toContain('\nWhy: ');
    expect(message).toContain('\nFix: ');
    expect(message).toEndWith(`[${code}] docs-next/reference/errors.md#${code.toLowerCase()}`);
  };

  it('says what, where, why and how to fix in full', () => {
    expect(() => compile('export function App() { return <main route="about" />; }')).toThrow([
      'auwla: The route \'about\' doesn\'t start with \'/\' (./App.tsx:1:38)',
      '',
      '  1 | export function App() { return <main route="about" />; }',
      '    |                                      ^^^^^^^^^^^^^',
      '',
    ].join('\n'));
  });

  it.each([
    ['a dynamic pattern', 'export function App() { let p = "/"; return <main route={p} />; }', '`route` is given a value worked out while the app runs (./App.tsx:1:51)', 'AW-R001'],
    ['a pattern without a leading slash', 'export function App() { return <main route="about" />; }', 'The route \'about\' doesn\'t start with \'/\' (./App.tsx:1:38)', 'AW-R001'],
    ['a query in a pattern', 'export function App() { return <main route="/a?b" />; }', 'The route \'/a?b\' has a query or hash (./App.tsx:1:38)', 'AW-R001'],
    ['a wildcard that is not last', 'export function App() { return <main route="/*/a" />; }', 'The route \'/*/a\' has a \'*\' before its end (./App.tsx:1:38)', 'AW-R001'],
    ['a parameter twice', 'export function App() { return <main route="/:id/:id" />; }', 'The route \'/:id/:id\' uses the parameter \':id\' twice (./App.tsx:1:38)', 'AW-R001'],
    ['a route outside a component', 'const view = <main route="/" />;', 'This `route` is outside any component (./App.tsx:1:20)', 'AW-R007'],
    ['a keyed route element', 'export function App() { return <main route="/" key="k" />; }', 'An element with a `route` also has a `key` (./App.tsx:1:48)', 'AW-R008'],
    ['two siblings with one pattern', 'export function App() { return <main><p route="/" /><p route="/" /></main>; }', 'The route \'/\' is declared twice (./App.tsx:1:56)', 'AW-R005'],
    ['patterns that differ only by a parameter name', 'export function App() { return <main><p route="/a/:x" /><p route="/a/:y" /></main>; }', 'The routes \'/a/:x\' and \'/a/:y\' match the same paths (./App.tsx:1:60)', 'AW-R005'],
    ['a child of a catch-all', 'export function App() { return <main route="/*"><p route="/a" /></main>; }', 'The route \'/a\' is inside \'/*\', which ends in \'*\' (./App.tsx:1:52)', 'AW-R004'],
    ['a child reusing a parameter', 'export function App() { return <main route="/:id"><p route="/:id" /></main>; }', 'The route \'/:id\' uses \':id\', which the route around it, \'/:id\', already uses (./App.tsx:1:54)', 'AW-R001'],
    ['a link to no route', 'export function App() { return <main route="/"><a route-to="/missing" /></main>; }', '`route-to` links to \'/missing\', which no route declares (./App.tsx:1:51)', 'AW-R011'],
    ['a string link to a route with params', 'export function App() { return <main route="/:id"><a route-to="/:id" /></main>; }', '`route-to` links to \'/:id\' without its parameter \'id\' (./App.tsx:1:54)', 'AW-R012'],
    ['a link without its params', 'export function App() { return <main route="/:id"><a route-to={{ path: "/:id" }} /></main>; }', 'The `route-to` object for \'/:id\' has no `params` (./App.tsx:1:54)', 'AW-R012'],
    ['a link with the wrong params', 'export function App() { return <main route="/:id"><a route-to={{ path: "/:id", params: { wrong: 1 } }} /></main>; }', 'The `params` for \'/:id\' are missing \'id\' and include \'wrong\', which the route doesn\'t have (./App.tsx:1:54)', 'AW-R012'],
    ['a link with a parameter twice', 'export function App() { return <main route="/:id"><a route-to={{ path: "/:id", params: { id: 1, id: 2 } }} /></main>; }', 'The `params` object of this `route-to` has `id` twice (./App.tsx:1:54)', 'AW-R012'],
    ['a catch-all link without its rest', 'export function App() { return <main route="/*"><a route-to={{ path: "/*", params: {} }} /></main>; }', 'The `params` for \'/*\' are missing \'*\' (./App.tsx:1:52)', 'AW-R012'],
    ['a link with an unknown field', 'export function App() { return <main route="/"><a route-to={{ path: "/", replace: true }} /></main>; }', 'The `route-to` object has a `replace` field (./App.tsx:1:51)', 'AW-R012'],
    ['a link with a dynamic path', 'export function App() { let p = "/"; return <main route="/"><a route-to={{ path: p }} /></main>; }', 'The `route-to` object\'s `path` isn\'t a plain string (./App.tsx:1:64)', 'AW-R012'],
    ['a link on a button', 'export function App() { return <main route="/"><button route-to="/" /></main>; }', '`route-to` is on <button>, not on an <a> (./App.tsx:1:56)', 'AW-R010'],
    ['a link on a component', 'function Link() { return <a />; } export function App() { return <main route="/"><Link route-to="/" /></main>; }', '`route-to` is on <Link>, not on an <a> (./App.tsx:1:88)', 'AW-R010'],
    ['a link with an href', 'export function App() { return <main route="/"><a href="/" route-to="/" /></main>; }', 'An <a> has both `route-to` and `href` (./App.tsx:1:60)', 'AW-R010'],
    ['a link with a spread', 'export function App() { const p = {}; return <main route="/"><a {...p} route-to="/" /></main>; }', 'An <a> with `route-to` also spreads props (`{...props}`) (./App.tsx:1:72)', 'AW-R010'],
    ['a route-status without a route', 'export function App() { return <main route="/"><p route-status={404} /></main>; }', '`route-status` is on an element without a `route` (./App.tsx:1:51)', 'AW-R006'],
    ['a route-status as a string', 'export function App() { return <main route="/*" route-status="404" />; }', '`route-status` isn\'t a number from 200 to 599 written in braces (./App.tsx:1:49)', 'AW-R006'],
    ['a dynamic route-status', 'export function App() { const s = 404; return <main route="/*" route-status={s} />; }', '`route-status` isn\'t a number from 200 to 599 written in braces (./App.tsx:1:64)', 'AW-R006'],
    ['a route-status out of range', 'export function App() { return <main route="/*" route-status={99} />; }', '`route-status` isn\'t a number from 200 to 599 written in braces (./App.tsx:1:49)', 'AW-R006'],
  ])('%s', (_name, source, what, code) => {
    expectExplained(() => compile(source), what, code);
  });

  it('a parameter a component\'s route context already declares', () => {
    expectExplained(() => compile(
      `import { Detail } from './Detail'; export function App() { return <Detail route="/:id" />; }`,
      { './Detail.tsx': `export function Detail() { return <p route="/:id">Detail</p>; }` },
    ), 'The route \'/:id\' uses \':id\', which the route around it, \'/:id\', already uses (./Detail.tsx:1:38)', 'AW-R001');
  });

  it('a route below a component called at a catch-all', () => {
    expectExplained(() => compile(
      `import { Detail } from './Detail'; export function App() { return <Detail route="/*" />; }`,
      { './Detail.tsx': `export function Detail() { return <p route="/">Detail</p>; }` },
    ), 'The route \'/\' is inside \'/*\', which ends in \'*\' (./Detail.tsx:1:38)', 'AW-R004');
  });

  it('a component that renders routes and itself', () => {
    expectExplained(() => compile(`
      function Tree() { return <ul><li route="/leaf">leaf</li><Tree /></ul>; }
      export function App() { return <Tree />; }`), 'A component with routes renders itself: App → Tree → Tree (./App.tsx:2:63)', 'AW-R002');
  });

  it('a component in several contexts whose props are an array pattern', () => {
    expectExplained(() => compile(`
      function Tabs([first]) { return <b route="/x">{first}</b>; }
      export function App() { return <main><i route="/a"><Tabs /></i><i route="/b"><Tabs /></i></main>; }`),
    'This component\'s props parameter is neither a name nor a destructured object (./App.tsx:2:21)', 'AW-R009');
  });
});

describe('$routed preparations', () => {
  const page = (body: string) => `export function Page() { ${body} return <p>{page.title}</p>; }`;
  const routedApp = (body: string) => `${page(body)} function App() { return <Page route="/admin/:section" />; }`;

  it('registers the callback, reads the prepared value, and lists it on its route', () => {
    const output = compile(routedApp('const page = $routed(({ params }) => ({ title: params.section }));'))['./App.tsx']!;
    expect(output).toContain('registerRoutedPreparation');
    expect(output).toContain('readRoutedPreparation("./App.tsx#routed:Page:0")');
    expect(output).toContain('preparations: ["./App.tsx#routed:Page:0"]');
  });

  it('attaches through an imported route component', () => {
    const output = compile(
      `import { ReportPage } from './ReportPage'; export function App() { return <ReportPage route="/reports/:reportId" />; }`,
      { './ReportPage.tsx': `export function ReportPage() { const page = $routed(({ params }) => ({ id: params.reportId })); return <p>{page.id}</p>; }` },
    );
    expect(output['./App.tsx']).toContain('preparations: ["./ReportPage.tsx#routed:ReportPage:0"]');
  });

  it('drops a server-backed body and its #server import from a client build, and keeps it for a server', () => {
    const source = `import { reports } from '#server/reports';
      ${routedApp('const page = $routed(({ params, services }) => services.admin.load(params.section, reports));')}`;
    const client = compileModules({ './App.tsx': source }, { routedEnvironment: 'client' })['./App.tsx']!;
    expect(client).toContain('server: true');
    expect(client).not.toContain('services.admin.load');
    expect(client).not.toContain('#server/reports');
    expect(client).toMatch(/await [^;]*\$prepareInitialRoute\(\)/);
    const server = compileModules({ './App.tsx': source }, { routedEnvironment: 'server' })['./App.tsx']!;
    expect(server).toContain('services.admin.load');
    expect(server).not.toContain('prepareInitialRoute');
  });

  it('drops @auwla/server and server-only helper imports used only inside $routed from a client build', () => {
    const source = `import { error } from '@auwla/server';
      import { serverHelper, clientLabel } from './shared';
      export function Page() {
        const page = $routed(async ({ params }) => {
          const item = await serverHelper(params.section);
          if (item === null) return error({ message: 'Missing' }, { status: 404 });
          return item;
        });
        return <p>{clientLabel}:{page.title}</p>;
      }
      function App() { return <Page route="/admin/:section" />; }`;
    const shared = `export async function serverHelper(id: string) { return { title: id }; }
      export const clientLabel = 'Item';`;

    const client = compileModules({ './App.tsx': source, './shared.ts': shared }, { routedEnvironment: 'client' })['./App.tsx']!;
    expect(client).toContain('server: true');
    expect(client).not.toContain('@auwla/server');
    expect(client).not.toContain('serverHelper');
    expect(client).toContain('clientLabel');

    const server = compileModules({ './App.tsx': source, './shared.ts': shared }, { routedEnvironment: 'server' })['./App.tsx']!;
    expect(server).toContain('@auwla/server');
    expect(server).toContain('serverHelper');
  });

  it('settles sources made inside a callback where they are made', () => {
    const output = compile(routedApp(`const page = $routed(({ routeState }) => {
      const result = $fetch('/api/items');
      routeState.items = result.map((item) => item.name);
      return { title: routeState.items.join() };
    });`))['./App.tsx']!;
    // Later stages compile the callback's body like any function's, so only the lowering's
    // shape is checked: an async callback given `read`, wrapped, with the settler.
    expect(output).toContain('withRoutedSources(async ({ routeState }, _routedRead)');
    expect(output).toMatch(/await [^;]*_routedRead\)\([^;]*\$fetch\('\/api\/items'\)/);
    expect(output).toContain('settle: $settleRoutedValue');
  });

  it('compiles a preparation of a component compiled on its own', () => {
    expect(() => compile(page('const page = $routed(({ params }) => params.id);'))).not.toThrow();
  });

  it.each([
    ['at module scope', `const page = $routed(({ params }) => params.id); export function App() { return <p route="/">{page}</p>; }`,
      '`$routed` is called at the top of the module (./App.tsx:1:14)', 'AW-R013'],
    ['inside a nested callback', routedApp('const run = () => $routed(() => 1); const page = { title: "" };'),
      '`$routed` is called inside a function that isn\'t a component (./App.tsx:1:44)', 'AW-R013'],
    ['assigned to a let', routedApp('let page = $routed(({ params }) => params.id);'),
      '`$routed(…)` isn\'t the whole value of a `const` (./App.tsx:1:37)', 'AW-R013'],
    ['with a callback by name', routedApp('const load = () => 1; const page = $routed(load);'),
      '`$routed` is given a function by name, not written inline (./App.tsx:1:69)', 'AW-R013'],
    ['with a context rest', routedApp('const page = $routed(({ params, ...rest }) => params.id);'),
      'The `$routed` preparation collects its context fields with `...` (./App.tsx:1:58)', 'AW-R014'],
    ['with two context objects', routedApp('const page = $routed((a, b) => 1);'),
      'The `$routed` preparation has more than one parameter (./App.tsx:1:47)', 'AW-R014'],
    ['capturing the instance', `export function Page(props) { const page = $routed(({ params }) => props.tenant + params.id); return <p>{page}</p>; }
      function App() { return <Page route="/:id" />; }`,
    'The `$routed` preparation reads `props`, which is declared in the component (./App.tsx:1:68)', 'AW-R015'],
    ['in a component no route shows', `export function Page() { const page = $routed(() => ({ title: 'x' })); return <p>{page.title}</p>; }
      export function App() { return <main route="/"><Page /></main>; }`,
    '<Page> calls `$routed`, but no route shows <Page> (./App.tsx:1:39)', 'AW-R003'],
  ])('$routed %s is an error', (_name, source, what, code) => {
    let message = '';
    try {
      compile(source);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toStartWith(`auwla: ${what}\n`);
    expect(message).toContain('\nWhy: ');
    expect(message).toContain('\nFix: ');
    expect(message).toEndWith(`[${code}] docs-next/reference/errors.md#${code.toLowerCase()}`);
  });

  it('a preparation no route runs, in an application that mounts', () => {
    expect(() => compileModules({
      './main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
      './App.tsx': `export function App() { const page = $routed(({ services }) => services.reports.load()); return <main>{page.title}</main>; }`,
    })).toThrow('auwla: <App> calls `$routed`, but no route shows <App> (./App.tsx:1:38)');
  });
});
