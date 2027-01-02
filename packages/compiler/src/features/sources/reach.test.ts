/** Where readiness is emitted (`wiki/compiler/sources.md`). Behavior is pinned by `tests/cases/sources.test.ts`. */
import { describe, expect, it } from 'bun:test';
import { analyze } from '../../core/syntax';
import { compileModules } from '../../pipeline';

function compile(source: string, modules: Record<string, string> = {}): string {
  return compileModules({ ...modules, './App.tsx': source })['./App.tsx']!;
}

/** `shout` declared as written, not waiting for a source. */
const UNWRAPPED_SHOUT = /\b(?:let|const) shout = 'hi'\.toUpperCase\(\);/;

describe('readiness reach', () => {
  it('leaves values that can never hold a source native', () => {
    const output = compile(`
      import { $fetch } from '@auwla/data';
      export function App() {
        let count = 0;
        const user = $fetch('/user');
        const doubled = count * 2;
        const names = ['a', 'b'].map((name) => name.toUpperCase());
        return <main>
          <p>{user.name}</p>
          <b>{doubled}</b>
          <i>{names.join(',')}</i>
          <button onClick={(event) => { count += event.detail; }}>add</button>
        </main>;
      }`);

    expect(output).toMatch(/readSourceValue\(user\)/);
    expect(output).not.toMatch(/readSourceValue\((count|doubled|names|name|event)\)/);
    expect(output).not.toMatch(/whenSourceInputs\(\(\) => \[[^\]]*\b(count|names)\b/);
  });

  it('follows a source through a prop, and only that prop', () => {
    const output = compile(`
      import { $read } from '@auwla/data';
      function Stat({ label, value }) {
        return <p>{label}: {value}</p>;
      }
      export function App() {
        const total = $read(Promise.resolve(3));
        return <Stat label="Total" value={total} />;
      }`);

    expect(output).toMatch(/readSourceValue\(value\)/);
    expect(output).not.toMatch(/readSourceValue\(label\)/);
  });

  it('keeps guarded member refs assignable', () => {
    const output = compile(`
      import { $read } from '@auwla/data';
      export function App({ editor, key }) {
        const label = $read(Promise.resolve('ready'));
        return <main>
          <canvas ref={editor.connect} />
          <div ref={editor[key]} />
          <p>{label}</p>
        </main>;
      }`);

    expect(output).toMatch(/mutationTarget\([^\n]*"connect", [\w$]+\)\.value = _refNode\d+/);
    expect(output).toMatch(/mutationTarget\([^\n]*readSourceValue\(key\), [\w$]+\)\.value = _refNode\d+/);
  });

  it('keeps readiness in the function when a nested block has shared state', () => {
    const source = `
      import { $read } from '@auwla/data';
      export function build(box) {
        if (box.items) {
          const size = measure(box);
          return box.items.map(point => point.x - size.x);
        }

        const size = measure(box);
        return size.x;
      }`;
    const output = compileModules({ './build.ts': source })['./build.ts']!;
    const module = analyze(output, { lang: 'ts', sourceType: 'module' });
    const references = module.references.filter((reference) => /^_source(Step|Binding)/.test(reference.name));
    const unresolved = references.filter((reference) => reference.binding === null);

    expect(references.length).toBeGreaterThan(0);
    expect(unresolved.map((reference) => reference.name)).toEqual([]);
  });

  it('assumes values from unknown code can hold one once a raw source reaches it', () => {
    const output = compile(`
      import { $read } from '@auwla/data';
      export function App() {
        const boxes = [$read(Promise.resolve({ name: 'Ada' }))];
        return <p>{boxes.map((box) => box.name).join(',')}</p>;
      }`);

    expect(output).toMatch(/readSourceValue\(box\)/);
  });

  it('never takes what the bundler gives a module for a source', () => {
    // Wrapped as `readSourceValue(import.meta.env).DEV`, the development check could not be folded
    // away, and a production build kept the devtools (2026-12-07).
    const output = compile(`
      import { $read } from '@auwla/data';
      export function App() {
        const boxes = [$read(Promise.resolve({ name: 'Ada' }))];
        const dev = import.meta.env.DEV;
        return <p>{boxes.map((box) => box.name).join(',')}{dev ? 'dev' : ''}</p>;
      }`);

    expect(output).toMatch(/readSourceValue\(box\)/);
    expect(output).toContain('import.meta.env.DEV');
    expect(output).not.toMatch(/readSourceValue\(import\.meta/);
  });

  describe('mount', () => {
    // A component that waits, and a call this proof cannot see into. If something unknown
    // could run the component, that call could wait too, and every such call is guarded.
    const app = `import { $fetch } from '@auwla/data';
      export function App() {
        const user = $fetch('/user');
        const label = String(Math.random());
        return <p>{user.name}{label}</p>;
      }`;

    it('does not count as unknown code running a component from another file', () => {
      const alone = compileModules({ './App.tsx': app })['./App.tsx']!;
      const mounted = compileModules({
        './App.tsx': app,
        './main.ts': `import { mount } from '@auwla/runtime';
          import { App } from './App';
          mount('root', App);`,
      })['./App.tsx']!;

      expect(mounted).toBe(alone);
    });

    it('does not count as unknown code running a component from the same file', () => {
      const alone = compileModules({ './App.tsx': app })['./App.tsx']!;
      const mounted = compileModules({
        './App.tsx': `import { mount } from '@auwla/runtime';
          ${app}
          mount('root', App);`,
      })['./App.tsx']!;

      expect(mounted.match(/whenSourceInputs|readSourceValue/g)).toEqual(alone.match(/whenSourceInputs|readSourceValue/g));
    });

    it('still counts a function of the same name from elsewhere as unknown code', () => {
      const alone = compileModules({ './App.tsx': app })['./App.tsx']!;
      const mounted = compileModules({
        './App.tsx': app,
        './main.ts': `import { mount } from 'some-other-package';
          import { App } from './App';
          mount('root', App);`,
      })['./App.tsx']!;

      expect(mounted).not.toBe(alone);
    });

    // A server build compiles the server entry with the components. Before, `app.ssr(App)` ran App
    // from unknown code, so App compiled with readiness on the server and without it in the
    // browser, and the server's HTML did not fit the browser's templates.
    const server = (setup: string) => compileModules({
      './App.tsx': app,
      './server.ts': `${setup}
        import { App } from './App';
        app.get('/api/user', () => ({ name: 'Ada' }));
        app.ssr(App);
        export default app;`,
    })['./App.tsx']!;

    it("does not count a server app's ssr(App) or its handlers as unknown code", () => {
      const alone = compileModules({ './App.tsx': app })['./App.tsx']!;

      expect(server(`import { serve } from '@auwla/server'; const app = serve({});`)).toBe(alone);
      expect(server(`import { serve } from '@auwla/server'; const app = serve({}).get('/', () => 'ok');`)).toBe(alone);
    });

    it('still counts the same calls on a value from code the proof cannot see', () => {
      const alone = compileModules({ './App.tsx': app })['./App.tsx']!;

      expect(server(`function serve() { return globalThis.server; } const app = serve();`)).not.toBe(alone);
      expect(server(`import { serve } from '@auwla/server'; let app = serve({}); app = globalThis.server;`)).not.toBe(alone);
    });
  });

  describe('entries', () => {
    const helper = `export function shown(value) { return value + 1; }`;

    it('follows what the graph passes to an export that is not an entry', () => {
      const modules = {
        './helper.ts': helper,
        './App.tsx': `import { $fetch } from '@auwla/data';
          import { shown } from './helper';
          export function App() {
            const user = $fetch('/user');
            return <p>{user.name}{shown(1)}</p>;
          }`,
      };
      const everyExport = compileModules(modules)['./helper.ts']!;
      const fromEntry = compileModules(modules, { entries: ['./App.tsx'] })['./helper.ts']!;

      expect(everyExport).toMatch(/readSourceValue\(value\)/);
      expect(fromEntry).not.toMatch(/readSourceValue/);
    });

    /** The helper, where the app imports it from `file` and calls it with `argument`. */
    const calledWith = (argument: string, file: string) => compileModules({
      './helper.ts': helper,
      './barrel.ts': `export * from './helper';`,
      './App.tsx': `import { $fetch } from '@auwla/data';
        import { shown } from '${file}';
        export function App() {
          const user = $fetch('/user');
          return <p>{shown(${argument})}{user.name}</p>;
        }`,
    }, { entries: ['./App.tsx'] })['./helper.ts']!;

    // Both show the same page (`given.dom.test.ts`). By name, the call reads the request once it has loaded, and the
    // helper gets its data. Made in the call, the helper gets the request itself and reads through it.
    it('still sees a source the graph passes to that export', () => {
      expect(calledWith("$fetch('/user')", './helper')).toMatch(/readSourceValue\(value\)/);
      expect(calledWith('user', './helper')).not.toMatch(/readSourceValue/);
    });

    it('follows those calls through a barrel', () => {
      expect(calledWith("$fetch('/user')", './barrel')).toMatch(/readSourceValue\(value\)/);
      expect(calledWith('user', './barrel')).not.toMatch(/readSourceValue/);
    });

    it.each([
      ['a named re-export', `export { shown } from './helper';`],
      ['a star re-export', `export * from './helper';`],
      ['an import exported again', `import { shown } from './helper'; export { shown };`],
    ])('counts an export the entry forwards through %s as used from outside', (_name, forwarding) => {
      const modules = {
        './helper.ts': helper,
        './App.tsx': `import { $fetch } from '@auwla/data';
          ${forwarding}
          export function App() { const user = $fetch('/user'); return <p>{user.name}</p>; }`,
      };
      expect(compileModules(modules, { entries: ['./App.tsx'] })['./helper.ts']!).toMatch(/readSourceValue\(value\)/);
    });

    it.each([
      ['a namespace import', helper, `import * as helper from './helper';`, 'helper.shown(user)'],
      ['a dynamic import', helper, ``, `import('./helper').then((helper) => helper.shown(user)) && 1`],
      ['a captured default export', `function shown(value) { return value + 1; } export default shown;`, `import shown from './helper';`, 'shown(user)'],
      ['an anonymous default export', `export default (value) => value + 1;`, `import shown from './helper';`, 'shown(user)'],
    ])('keeps what it cannot follow by name: %s', (_name, source, imports, use) => {
      const modules = {
        './helper.ts': source,
        './App.tsx': `import { $fetch } from '@auwla/data';
          ${imports}
          export function App() { const user = $fetch('/user'); return <p>{${use}}</p>; }`,
      };
      expect(compileModules(modules, { entries: ['./App.tsx'] })['./helper.ts']!).toMatch(/readSourceValue\(value\)/);
    });
  });

  it('assumes code outside the graph can create sources', () => {
    const output = compile(`
      import { $fetch } from '@auwla/data';
      import { load } from 'some-library';
      export function App() {
        const user = $fetch('/user');
        const item = load();
        return <p>{user.name}{item.name}</p>;
      }`);

    expect(output).toMatch(/readSourceValue\(item\)/);
  });

  it('brings in nothing unknown through a stylesheet, unlike a library', () => {
    // Every `.auwla` file with a <style> imports its stylesheet. Before, that import made values
    // from unknown code possible sources across the whole app, so a component that shows only
    // markup got readiness code and the data package's internals.
    const files = (extra: string) => ({
      './main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      // The call is what a library's values could reach; a module of plain markup reads none.
      './Footer.tsx': `${extra}\nexport function Footer() { return <footer>{'Triaxis'.toUpperCase()}</footer>; }`,
      './App.tsx': `import { $fetch } from '@auwla/data';
        import { Footer } from './Footer';
        export function App() {
          const items = $fetch('/items');
          return <main><p>{items.length}</p><Footer /></main>;
        }`,
    });
    const options = { entries: ['./main.ts'] };

    const styled = compileModules(files(`import './Footer.css';`), options)['./Footer.tsx']!;
    expect(styled).toContain(`import './Footer.css'`);
    expect(styled).not.toContain('@auwla/data');

    const library = compileModules(files(`import 'some-library';`), options)['./Footer.tsx']!;
    expect(library).toContain('@auwla/data/internal');
  });

  it("reads a component's closing tag as no call of its own", () => {
    // `</Panel>` names Panel again. Before, that reference counted as unknown code running Panel,
    // whose props read a source, so every call to unknown code (here `toUpperCase`) could wait.
    const files = (panel: string) => ({
      './main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './Panel.tsx': 'export function Panel({ busy, children }) { return <section>{busy ? "Saving" : children}</section>; }',
      './App.tsx': `import { Panel } from './Panel';
        export function App() {
          const items = $fetch('/items');
          const shout = 'hi'.toUpperCase();
          return <main><h1>{shout}</h1>${panel}</main>;
        }`,
    });
    const options = { entries: ['./main.ts'] };

    const closed = compileModules(files('<Panel busy={items.length}><p>child</p></Panel>'), options)['./App.tsx']!;
    const selfClosed = compileModules(files('<Panel busy={items.length} children={<p>child</p>} />'), options)['./App.tsx']!;
    // Not waiting: the call as written. (It never changes either, so it stays a `const`: `fixed.ts`.)
    expect(selfClosed).toMatch(UNWRAPPED_SHOUT);
    expect(closed).toMatch(UNWRAPPED_SHOUT);
  });

  it('runs a form action on submit, never from unknown code inside a render', () => {
    // `$forms` calls its action from a submit. Before, an action reading a source or awaiting a
    // source-returning call counted as unknown code running a function that waits, so every call to
    // unknown code (here `toUpperCase`) could wait.
    const files = (form: string) => ({
      './main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './App.tsx': `
        function save(name) { return $fetch('/save', { query: { name } }); }
        export function App() {
          const items = $fetch('/items');
          const shout = 'hi'.toUpperCase();
          const form = ${form};
          return <main><h1>{shout}</h1><p>{items.length}</p><form onSubmit={form.submit} /></main>;
        }`,
    });
    const options = { entries: ['./main.ts'] };
    const action = `async (fields) => { const saved = await save(fields.get('name') + items.length); return saved; }`;

    for (const form of [`$forms(${action})`, `$forms({ action: ${action} })`]) {
      expect(compileModules(files(form), options)['./App.tsx']!).toMatch(UNWRAPPED_SHOUT);
    }
    // Handed to code outside the graph, the same action still counts.
    const handed = compileModules(files(`record(${action})`), options)['./App.tsx']!;
    expect(handed).not.toMatch(UNWRAPPED_SHOUT);
    expect(handed).toContain(`shout = _data.whenSourceInputs(`);
  });

  it('recognizes a custom runtimePath as a framework import and non-GET $fetch as a promise', () => {
    const out = compileModules({
      './main.ts': `import { mount } from 'auwla-native-runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './App.tsx': `
        import { $fetch } from '@auwla/data';
        import { helper } from './helper';
        function save(name: string) { return $fetch('/save', { method: 'POST', body: { name } }); }
        export function App() {
          const items = $fetch('/items');
          const label = helper('hi');
          return <main><p>{label}</p><p>{items.length}</p><button onClick={() => void save('a')}>Go</button></main>;
        }`,
      './helper.ts': `export function helper(text: string) { return text.toUpperCase(); }`,
    }, { entries: ['./main.ts'], runtimePath: 'auwla-native-runtime' });
    expect(out['./helper.ts']).not.toContain('@auwla/data/internal');
    expect(out['./App.tsx']).not.toContain('whenSourceInputs(() => [], () => helper');
  });

  it("hands a request whole to the runtime's own functions, and to the functions they return", () => {
    // `optimistic` (`@auwla/utils`) is compiled with the app, and tracks and disposes the
    // request it starts. Read as an unknown call's argument, the request, still loading, threw
    // "read before it committed" when a vote was clicked in a built app.
    const output = compileModules({ './start.ts': `
      import { $read } from '@auwla/data';
      import { trackResolvedValue, protectLiveSources } from '@auwla/data/internal';
      export function start(promise, sources) {
        const release = protectLiveSources(sources);
        const request = $read(promise);
        const tracker = trackResolvedValue(request);
        release(request);
        record(request);
        return tracker;
      }` })['./start.ts']!;
    expect(output).toContain('_data.sourceHandedInput(_data.sourceBindingInput(request,');
    expect(output).toContain('() => trackResolvedValue(request)');
    expect(output).toContain('(release)(request)');
    // Other code still gets the request's value. `record` is a global no host defines, so what
    // it is handed is registered as it crosses, once the arguments are evaluated: the runtime
    // makes the call (`handlers/foreign-crossings.ts`, `callHanded`).
    expect(output).toContain('_MD.callHanded(_MD.calleeOf(record, true), [_data.readSourceValue(request)], [0], false');
  });

  it('keeps a module of plain markup free of readiness once unknown values may hold a source', () => {
    // A source made inside an object literal counts as reaching unknown code. Before, that made every
    // module in the app need readiness, even a footer that evaluates nothing.
    const files = (footer: string) => ({
      './main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './Footer.tsx': `export function Footer() { return <footer>${footer}</footer>; }`,
      './App.tsx': `import { Footer } from './Footer';
        export function App() {
          const rows = [{ count: $fetch('/items') }];
          return <main><p>{rows.length}</p><Footer /></main>;
        }`,
    });
    const options = { entries: ['./main.ts'] };

    const plain = compileModules(files('<p class="mark">"Triaxis"</p>'), options)['./Footer.tsx']!;
    expect(plain).not.toContain('@auwla/data');

    // A global could hold anything code outside the graph put there.
    const global = compileModules(files('<p>{location.host}</p>'), options)['./Footer.tsx']!;
    expect(global).toContain('@auwla/data/internal');
  });

  it("brings in nothing unknown through a route's lazy page, unlike an authored import()", () => {
    // In a browser build a page imported only for its route loads with `import()`, whose namespace
    // goes straight to the router. Before, any `import()` made every value from unknown code a
    // possible source, so the handler's `event.preventDefault()` was wrapped in readiness.
    const files = (extra: string) => ({
      './main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './Page.tsx': 'export function Page() { return <p>page</p>; }',
      './App.tsx': `import { Page } from './Page';
        export function App() {
          const items = $fetch('/items');
          function add(event) { event.preventDefault(); }
          const made = make();
          ${extra}
          return <main><form onSubmit={add}><p>{items.length}{made.name}</p></form><Page route="/page" /></main>;
        }`,
    });
    const options = { entries: ['./main.ts'], routedEnvironment: 'client' as const };

    const lazy = compileModules(files(''), options)['./App.tsx']!;
    expect(lazy).toContain('import("./Page.tsx")');
    expect(lazy).not.toMatch(/readSourceValue\((event|made)\)/);

    const authored = compileModules(files("import('./Page').then((module) => record(module));"), options)['./App.tsx']!;
    expect(authored).toMatch(/readSourceValue\(made\)/);
    // Nothing waits in a handler, whatever unknown code may hold.
    expect(authored).not.toMatch(/readSourceValue\(event\)/);
    // Where unknown code may hold a source, the route's loader still carries no readiness: it
    // resolves to a component only the router reads (review 2026-12-03: every route's loader in
    // every first page was wrapped in readiness guards).
    expect(authored).toContain('moduleLoader: () => import("./Page.tsx").then((m) => [m["Page"]]) }');

    // A route that chooses between pages loads the second one from a list.
    const choosing = (extra: string) => {
      const all = files(extra);
      return {
        ...all,
        './Other.tsx': 'export function Other() { return <p>other</p>; }',
        './App.tsx': `import { Other } from './Other';\nconst Choice = ({ other }) => other ? <Other /> : <Page />;\n${all['./App.tsx']}`
          .replace('<Page route="/page" />', '<Choice route="/page" other={made.other} /><p route="/">home</p>'),
      };
    };
    const chosen = compileModules(choosing(''), options)['./App.tsx']!;
    expect(chosen).toMatch(/also: \[\{ componentKey: "[^"]+", moduleLoader: \(\) => import\("[^"]+"\)\.then\(\(m\) => \[m\["\w+"\]\]\) \}\]/);
    expect(chosen).not.toMatch(/readSourceValue\((event|made)\)/);
  });

  it("gives a route's lazy page what its elements say, and no more", () => {
    // In a browser build the router loads `Page` by the `import()` that the compiler writes. As that reached the module from outside
    // the graph, anything could be in the page's props. So `me.name` in a literal could hold a request, and with that every value of
    // the app that comes from unknown code (2026-12-30: the rows of a chat had ten guards each, and in the server's build none).
    const files = (more: string) => ({
      './main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './Page.tsx': `export function Page({ me }) {
        const save = () => record({ name: me.name });
        return <p onClick={save}>{me.name}</p>;
      }`,
      './App.tsx': `import { Page } from './Page';
        export function App() {
          const me = $fetch('/me');
          const made = make();
          ${more}
          return <main><p>{made.name}</p><Page route="/page" me={me} /></main>;
        }`,
    });
    const compiled = (more: string, routedEnvironment: 'client' | 'server') => {
      return compileModules(files(more), { entries: ['./main.ts'], routedEnvironment });
    };

    const lazy = compiled('', 'client');
    expect(lazy['./App.tsx']).toContain('import("./Page.tsx")');
    expect(lazy['./App.tsx']).not.toMatch(/readSourceValue\(made\)/);
    expect(lazy['./Page.tsx']).toContain('readSourceValue(me, ');
    expect(compiled('', 'server')['./App.tsx']).not.toMatch(/readSourceValue\(made\)/);

    // One that the app loads itself can be given anything.
    expect(compiled("import('./Page').then((module) => module);", 'client')['./App.tsx']).toMatch(/readSourceValue\(made\)/);
  });

  it("doesn't take a loader an app wrote for the compiler's, which brings in unknown code", () => {
    const files = (call: string) => ({
      './main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './Page.tsx': 'export function Page() { return <p>page</p>; }',
      './App.tsx': `import { createRouteManifest } from '@auwla/router';
        ${call}
        export function App() {
          const items = $fetch('/items');
          const made = make();
          return <main><p>{items.length}{made.name}</p></main>;
        }`,
    });
    const options = { entries: ['./main.ts'], routedEnvironment: 'client' as const };
    // A manifest of the app's own, written as the compiler writes its table, inline: the router
    // runs its loader as written, and the namespace may reach the app (review 2026-12-03: the rule
    // took any framework call's table, and a fetched message stayed blank).
    const own = compileModules(files("export const manifest = createRouteManifest([{ id: 'page', pattern: '/page', metadata: { moduleLoader: () => import('./Page').then((m) => [m['Page']]) } }]);"), options)['./App.tsx']!;
    expect(own).toMatch(/readSourceValue\(made\)/);
  });

  it("sees the source a server function's facade returns", () => {
    // `server/generate.ts` writes these facades. Before, the internal creators counted as unknown
    // code, so a page or live function's result was a source only where something else in the
    // program made every unknown value one: a server's program showed its page as `[object Object]`.
    for (const creator of ['createPageSource', 'createStreamingSource']) {
      const output = compileModules({
        './main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
        './board.ts': `import { ${creator} as __aw_source } from '@auwla/data/internal';
          export function getBoard() { return __aw_source('/_fn/boards/getBoard', {}, 'live'); }`,
        './App.tsx': `import { getBoard } from './board';
          export function App() { const board = getBoard(); return <main>{board}</main>; }`,
      }, { entries: ['./main.ts'] })['./App.tsx']!;

      expect(output).toMatch(/readSourceValue\(board\)/);
    }
  });

  describe('in an app with server functions', () => {
    /** What `server/generate.ts` writes for a read, a write with a schema and one without. */
    const FUNCTIONS = `
      import { $fetch as __aw_fetch } from '@auwla/data';
      import { serverFunctionRequest as __aw_request, serverFormAction as __aw_form } from '@auwla/data/internal';
      export function getRows() { return __aw_fetch('/_fn/rows'); }
      export const addRow = /* @__PURE__ */ __aw_form((input) => __aw_fetch('/_fn/add', __aw_request("POST", input, true)), '/_fn/add', __aw_fetch);
      export function removeRow(id) { return __aw_fetch('/_fn/remove', __aw_request("DELETE", { id })); }`;
    const program = (app: string, modules: Record<string, string> = {}) => compileModules({
      './main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './functions.ts': FUNCTIONS,
      './App.tsx': `import { getRows, addRow, removeRow } from './functions';\n${app}`,
      ...modules,
    }, { entries: ['./main.ts'] });

    it('takes a write for a promise, so nothing else becomes a possible source', () => {
      // Its generated facade is a function given to `serverFormAction`, and its answer is awaited.
      const output = program(`
        import { Rows } from './Rows';
        export function App() {
          const rows = getRows();
          let last = '';
          const add = async () => { last = JSON.stringify(await addRow({ title: 'a' })); };
          const remove = async () => { last = String(await removeRow(1)); };
          return <main><p>{rows.length}</p><Rows /><button onClick={add} onBlur={remove}>{last}</button></main>;
        }`, {
        './Rows.tsx': `
          const ROWS = [{ id: 1, title: 'One' }];
          export function Rows() {
            const shout = 'hi'.toUpperCase();
            return <ul title={shout}>{ROWS.map((row) => <li key={row.id}>{row.title.trim()}</li>)}</ul>;
          }`,
      });

      expect(output['./App.tsx']!).toMatch(/readSourceValue\(rows\)/);
      expect(output['./Rows.tsx']!).not.toContain('_data');
    });

    it('keeps a search over loaded rows out of what waits', () => {
      const output = program(`
        export function App() {
          const rows = getRows();
          let query = '';
          let pressed = 0;
          const shown = rows.filter((row) => row.title.toLowerCase().includes(query.toLowerCase()));
          return <main>
            <input value={query} onInput={(event) => { query = event.currentTarget.value; }} />
            <button onClick={() => { pressed++; }}>{pressed}</button>
            <p>{shown.length}</p>
          </main>;
        }`)['./App.tsx']!;

      expect(output).toMatch(/readSourceValue\(rows\)/);
      expect(output).toMatch(/readSourceValue\(shown\)/);
      expect(output).not.toMatch(/readSourceValue\((query|pressed|row|event)\b/);
    });

    it('compiles what never waits beside a loaded value as in any other component', () => {
      const output = program(`
        export function App() {
          const rows = getRows();
          let query = '';
          return <main>
            <input value={query} onInput={(event) => { query = event.currentTarget.value; }} />
            <b>{\`Search: \${query}\`}</b>
            <ol>{rows.map((row) => <li key={row.id}>{\`\${row.title}!\`}</li>)}</ol>
            <a title={rows[0].title}>First</a>
            <p>{rows.length}</p>
          </main>;
        }`)['./App.tsx']!;

      // The input is a part of the template, with its own setters.
      expect(output).toMatch(/_input\["value"\] = /);
      expect(output).toMatch(/setFixedListener\([^,]+, "input"/);
      // A row's text is written into its node. Three children keep a slot: the list, the link
      // whose attribute waits, and the count. Each is written once, for the first value and later ones.
      expect(output.match(/createValueSlot\(|createIndexedValueSlot\(/g)).toHaveLength(3);
      expect(output.match(/createSiteComputation\(/g)).toHaveLength(3);
    });

    it('prints a list of loaded rows on the server from its values, inside the guard that waits for them', () => {
      const compiled = (list: string) => compileModules({
        './main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
        './functions.ts': FUNCTIONS,
        './App.tsx': `import { getRows } from './functions';
          export function App() { const rows = getRows(); let mark = '!'; return <ol onClick={() => { mark += '!'; }}>{${list}}</ol>; }`,
      }, { entries: ['./main.ts'], routedEnvironment: 'server' })['./App.tsx']!;

      const mapped = compiled('rows.map((row) => <li key={row.id}>{row.title + mark}</li>)');
      expect(mapped).toMatch(/whenSourceInputs\(\(\) => \[rows\], \(\) => _MD\.createPrintedList\(_data\.readSourceValue\(rows\), false, /);
      expect(mapped).not.toContain('createKeyedRenderValue');
      expect(compiled('Array.from(rows, (row) => <li key={row.id}>{row.title}</li>)'))
        .toMatch(/createPrintedList\(_data\.readSourceValue\(rows\), true, /);
      // A row that needs more than its values is mounted, as before.
      expect(compiled('rows.map((row) => <li key={row.id} onClick={() => row.id}>{row.title}</li>)')).not.toContain('createPrintedList');
    });

    it('still takes a request that may be paused, or whose method is not known, for a source', () => {
      for (const request of [`$fetch(url, { method: 'POST' })`, `$fetch('/save', url)`]) {
        const output = compileModules({
          './main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
          './App.tsx': `
            export function App() {
              let saved = null;
              const save = (url) => ${request};
              return <button onClick={() => { saved = save(null); }}>{saved}</button>;
            }`,
        }, { entries: ['./main.ts'] })['./App.tsx']!;
        expect(output).toMatch(/readSourceValue\(saved\)/);
      }
    });
  });

  describe('what loaded rows are made into', () => {
    /** The rows of one request changed by another's answer, as a list being edited is. */
    const edited = (rows: string, shown = 'rows.map((row) => <li key={row.id}>{row.name}<b>{row.score}</b></li>)', more = '') => compile(`
      import { $fetch } from '@auwla/data';
      ${more}
      export function App() {
        const list = $fetch('/list');
        const edit = $fetch('/edit');
        const rows = ${rows};
        return <ol>{${shown}}</ol>;
      }`);
    const CHANGED = 'list.rows.map((row) => row.id === edit.id ? { ...row, name: edit.name } : row)';

    it('checks the list they are in, not each value of each row', () => {
      const output = edited(CHANGED);
      // The guard around `map` waits while a row does, so no row is ever a marker.
      expect(output).toMatch(/whenSourceInputs\(\(\) => \[rows\]/);
      expect(output).toMatch(/readSourceValue\(edit\)/);
      expect(output).not.toMatch(/readSourceValue\(row\)|sourcePathInput/);
    });

    it('takes the function by name, and through the methods that hand rows on', () => {
      const named = compile(`
        import { $fetch } from '@auwla/data';
        export function App() {
          const list = $fetch('/list');
          const edit = $fetch('/edit');
          function change(row) { return row.id === edit.id ? { ...row, name: edit.name } : row; }
          const rows = list.rows.map(change);
          return <ol>{rows.map((row) => <li key={row.id}>{row.name}</li>)}</ol>;
        }`);
      expect(named).toMatch(/readSourceValue\(edit\)/);
      expect(named).not.toMatch(/readSourceValue\(row\)|sourcePathInput/);
      const chained = edited(`${CHANGED}.slice(1)`);
      expect(chained).not.toMatch(/readSourceValue\(row\)|sourcePathInput/);
    });

    it("still checks a row that map's callback may have left waiting, in the same expression", () => {
      const output = edited(`${CHANGED}.filter((kept) => kept.name.length > 2)`);
      expect(output).toMatch(/readSourceValue\(kept\)/);
    });

    it('still checks rows once the array may have been kept elsewhere, or holds sources', () => {
      expect(edited(`keep(${CHANGED})`)).toMatch(/readSourceValue\(row\)/);
      expect(edited("list.rows.map((row) => $fetch('/rows/' + row.id))")).toMatch(/readSourceValue\(row\)/);
      expect(edited('list.rows.reduce((all, row) => row.id === edit.id ? [...all, edit.name] : all, [])')).toMatch(/readSourceValue\(row\)/);
    });

    it("reads a library's map, or a class's own, as unknown code", () => {
      expect(edited('stream.map((row) => edit.name + row.id)')).toMatch(/readSourceValue\(row\)/);
      expect(edited(CHANGED, undefined, 'export class Rows { map(run) { this.run = run; return this; } }')).toMatch(/readSourceValue\(row\)/);
    });

    it('holds what a request gave, not the request, in an object made from it', () => {
      const output = compile(`
        import { $fetch } from '@auwla/data';
        export function App() {
          const user = $fetch('/user');
          const box = { user, at: 1 };
          return <p title={'x'.toUpperCase()}>{box.user.name}{box.at}</p>;
        }`);
      expect(output).toMatch(/let box = _data\.whenSourceInputs\(\(\) => \[user\]/);
      expect(output).not.toMatch(/sourcePathInput|readSourceValue\(readSourceValue\(box\)/);
    });

    /** Whether a value from unknown code counts as a possible source beside `source`, as `made` is one. */
    const spreads = (source: string): boolean => /readSourceValue\(made\)/.test(compile(`
      import { $fetch } from '@auwla/data';
      export function App() {
        const list = $fetch('/list');
        const edit = $fetch('/edit');
        const name = edit.name;
        const made = make();
        ${source}
        return <p title={made.name}>{shown.length}</p>;
      }`));

    it('knows the rows of a list put in order, or in an object, for data like any other', () => {
      // `.reverse()` gives the array it is called on, which nobody else has yet; an object is seen
      // once the guard around it is done waiting. Before, either one made every value from unknown
      // code in the whole app a possible source.
      expect(spreads(`const shown = ${CHANGED}.reverse();`)).toBe(false);
      expect(spreads(`const shown = ${CHANGED}.sort((left, right) => left.id - right.id);`)).toBe(false);
      expect(spreads(`const box = { rows: ${CHANGED}, more: [...${CHANGED}] }; const shown = box.rows;`)).toBe(false);
      expect(spreads(`const shown = keep({ rows: ${CHANGED} });`)).toBe(true);
      expect(spreads(`const shown = ${CHANGED}.reverse(); kept.rows = ${CHANGED};`)).toBe(true);
    });

    it('knows the rows of two lists joined for data, also of one that waits with the statement that takes it', () => {
      // A chat: what the server sent, and what was written since. `rowsOf` could edit `written`, so that waits while the
      // thread does. Its rows then counted as possibly waiting too, and every value of every row was checked.
      const output = compile(`
        import { $fetch } from '@auwla/data';
        function rowsOf(messages) {
          return messages.map((message, index) => {
            const before = messages[index - 1];
            return { message, first: before === undefined || before.mine !== message.mine };
          });
        }
        export function App() {
          const thread = $fetch('/thread');
          const written = [];
          const rows = rowsOf([...thread.messages, ...written]);
          return <main onClick={() => written.push({ id: 1, mine: true })}>{rows.map((row) => <p key={row.message.id}>{row.first}</p>)}</main>;
        }`);
      expect(output).toMatch(/whenSourceInputs\(\(\) => \[thread, _data\.sourceBindingInput\(written/);
      expect(output).not.toMatch(/readSourceValue\((messages?|before|index|row)\)|sourcePathInput/);
      expect(spreads(`const shown = [...${CHANGED}, ...keep()];`)).toBe(false);
    });

    it('takes a name behind a condition for its data, as it does the name alone', () => {
      expect(spreads('const shown = [{ title: list.ready ? name : "", at: name ?? "none" }];')).toBe(false);
      expect(spreads('const shown = [{ title: list.ready ? $fetch("/title") : name }];')).toBe(true);
    });

    it('takes an attribute for its data in a literal, by its name and by its path', () => {
      // `style={{ color }}` in one component, and every value from unknown code in the app was a possible source.
      const card = (parameter: string, body: string) => /readSourceValue\(made\)/.test(compile(`
        import { $fetch } from '@auwla/data';
        function Card(${parameter}) { ${body} }
        export function App() {
          const user = $fetch('/user');
          const made = make();
          return <main title={made.name}><Card user={user} color={user.color} /></main>;
        }`));

      expect(card('{ color }', 'return <p style={{ color }}>x</p>;')).toBe(false);
      expect(card('props', 'return <p style={{ color: props.color }}>x</p>;')).toBe(false);
      expect(card('{ user }', 'keep({ all: [user] }); return <p>{user.name}</p>;')).toBe(false);
      expect(card('props', 'keep({ all: [props.user] }); return <p>{props.user.name}</p>;')).toBe(false);
      // These hand over the attributes as they are.
      expect(card('props', 'keep(props); return <p>x</p>;')).toBe(true);
      expect(card('props', 'keep({ all: [props] }); return <p>x</p>;')).toBe(true);
      expect(card('{ color, ...others }', 'keep({ others }); return <p>x</p>;')).toBe(true);
    });

    it('reads no path of plain data as a request, though unknown code may hold one', () => {
      const output = compile(`
        import { $fetch } from '@auwla/data';
        function Row(props) { return <b title={props.user.name}>{props.row.count}{props.user}</b>; }
        export function App() {
          const boxes = [$fetch('/box')];
          const user = $fetch('/user');
          const rows = [{ id: 1, count: 2 }];
          return <ol>{rows.map((row) => <li key={row.id}>{row.count}<Row row={row} user={user} /></li>)}{boxes.length}</ol>;
        }`);
      expect(output).toContain('readSourceValue(props.user)');
      expect(output).not.toMatch(/readSourceValue\([^)]*\.count\)/);
    });
  });

  describe('what a function is given', () => {
    const program = (app: string, helper: string) => compileModules({
      './main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './helper.ts': helper,
      './App.tsx': `import { $fetch, $forms, $track, createDataRuntime } from '@auwla/data';
        import { shown } from './helper';
        ${app}`,
    }, { entries: ['./main.ts'] });
    const helperOf = (given: string, helper = 'export function shown(value) { return value.name; }') => program(`
        export function App() {
          const user = $fetch('/user');
          const name = user.name;
          const open = user.open;
          return <p>{${given}}</p>;
        }`, helper)['./helper.ts']!;

    it('is the data of a request, so a function that works on data has nothing to wait for', () => {
      // The guard around the call waits, and the call reads the name: a chat's rows are made by plain
      // code. Before, each step of the callback below was guarded, for each of a chat's messages.
      const output = program(`
        export function App() {
          const chat = $fetch('/chat');
          const messages = chat.messages;
          const rows = shown(messages, chat.kind === 'group');
          return <ol>{rows.map((row) => <li key={row.message.id}>{row.first ? 'first' : ''}</li>)}</ol>;
        }`, `
        export function shown(messages, group) {
          return messages.map((message, index) => {
            const before = messages[index - 1];
            const joins = (other) => other !== undefined && other.sender === message.sender;
            return { message, first: !joins(before) || group };
          });
        }`);
      expect(output['./helper.ts']!).not.toContain('_data');
      // What watches the call for edits is inside the guard, around the call alone.
      expect(output['./App.tsx']!).toMatch(
        /whenSourceInputs\(\(\) => \[.*?\], \(\) => _MD\.observeCompiled\(.*?\)\.finish\(shown\(_data\.readSourceValue\(messages\)/,
      );
    });

    it('is the data behind a condition too', () => {
      expect(helperOf('shown(user)')).not.toContain('_data');
      expect(helperOf('shown(open ? user : null)')).not.toContain('_data');
      expect(helperOf('shown(name ?? user)')).not.toContain('_data');
      expect(helperOf('shown(user as never)')).not.toContain('_data');
      expect(helperOf('shown(user, 1)', 'export function shown({ name }, at = 0) { return name + at; }')).not.toContain('_data');
    });

    it('is the request itself where it is made in the call, or asked about by the function', () => {
      expect(helperOf("shown($fetch('/other'))")).toMatch(/readSourceValue\(value\)/);
      expect(helperOf("shown(open ? $fetch('/other') : user)")).toMatch(/readSourceValue\(value\)/);
      expect(helperOf('shown(user)', "import { $track } from '@auwla/data'; export function shown(value) { return $track(value).pending ? '' : value.name; }"))
        .toMatch(/readSourceValue\(value\)/);
    });

    it('is the data of a request kept in a prop, by its path as by its name', () => {
      // `shown(props.user)` handed over the request itself, where `{ user }` and `shown(user)` gave its data.
      for (const [parameter, given] of [['{ user }', 'user'], ['props', 'props.user'], ['props', 'props?.user']]) {
        const output = program(`
          function Card(${parameter}) { return <b>{shown(${given})}</b>; }
          export function App() { const user = $fetch('/user'); return <Card user={user} />; }`, 'export function shown(value) { return value.name; }');
        expect(output['./helper.ts']!).not.toContain('_data');
        expect(output['./App.tsx']!).toContain(`shown(_data.readSourceValue(${given}))`);
      }
    });

    it('is the form or the held request itself, whose data is what it is', () => {
      const helper = 'export function shown(value) { return value.pending; }';
      const form = program(`export function App() { const form = $forms(async () => {}); return <p>{shown(form)}</p>; }`, helper);
      expect(form['./helper.ts']!).toMatch(/readSourceValue\(value\)/);
      const renamed = program(`
        const start = () => $forms(async () => {});
        export function App() { const form = start(); const same = form; return <p>{shown(same)}</p>; }`, helper);
      expect(renamed['./helper.ts']!).toMatch(/readSourceValue\(value\)/);
      for (const given of ['users', "data.$fetch('/users')"]) {
        const held = program(`
          const data = createDataRuntime();
          export function App() { const users = data.$fetch('/users'); return <p>{users.status}{shown(${given})}</p>; }`, helper);
        expect(held['./helper.ts']!).toMatch(/readSourceValue\(value\)/);
      }
    });

    it('may be anything once unknown code may hold a source', () => {
      const output = helperOf('shown(user)', `export const boxes = [$fetch('/box')]; export function shown(value) { return value.name; }`);
      expect(output).toMatch(/readSourceValue\(value\)/);
    });
  });

  describe('packages', () => {
    const files = (use = 'clsx("a", user.name)') => ({
      './App.tsx': `
        import { $fetch } from '@auwla/data';
        import { clsx } from 'clsx';
        export function App() {
          const user = $fetch('/user');
          const label = clsx('app');
          return <p class={label.name}>{user.name}{${use}}{'x'.toUpperCase()}</p>;
        }`,
    });
    const app = (makesNoSources: boolean, use?: string) => {
      return compileModules(files(use), { entries: ['./App.tsx'], makesNoSources: (specifier) => makesNoSources && specifier === 'clsx' })['./App.tsx']!;
    };

    it('brings no sources in from a package that has none to bring', () => {
      expect(app(false)).toMatch(/readSourceValue\(label\)/);
      expect(app(true)).not.toMatch(/readSourceValue\((label|clsx)\)/);
      expect(app(true)).toMatch(/readSourceValue\(user\)/);
    });

    it('still follows a source the app hands it, or the means to make one', () => {
      expect(app(true, "clsx($fetch('/x'))")).toMatch(/readSourceValue\(label\)/);
      expect(app(true, 'clsx(() => $fetch("/x"))')).toMatch(/readSourceValue\(label\)/);
      expect(app(true, 'clsx("/x", $fetch)')).toMatch(/readSourceValue\(label\)/);
    });
  });

  it('keeps every guard when eval is present', () => {
    const output = compile(`
      import { $fetch } from '@auwla/data';
      export function App() {
        let count = 0;
        const user = $fetch('/user');
        eval('count = 1');
        return <p>{user.name}{count}</p>;
      }`);

    expect(output).toMatch(/readSourceValue\(count\)/);
  });
});
