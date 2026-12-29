/**
 * Route regions side by side share one call (`route-runs.ts`). `tests/cases/routes.lazy.test.ts`,
 * "pages listed side by side each show in their place", compares the page with the reference.
 */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';
import type { Node } from 'yuku';
import { printJavaScript } from './print';
import { expression, statement } from './quote';
import { foldRouteRun, type PendingRouteSlot } from './route-runs';

const names = ['Home', 'Docs', 'Blog', 'Shop', 'Help', 'News'];
const pages = { './pages.tsx': names.map((name) => `export function ${name}() { return <h1>${name}</h1>; }`).join('\n') };
const route = (name: string) => `<${name} route="/${name.toLowerCase()}" />`;
/** An app showing `routes`; it imports only the pages they show, so each loads with its route. */
const app = (routes: string) => compileModules({
  ...pages,
  './App.tsx': `import { ${names.filter((name) => routes.includes(`<${name} `)).join(', ')} } from './pages';
    export function App() { return <main>${routes}</main>; }`,
}, { routedEnvironment: 'client' })['./App.tsx']!;
const slots = (code: string): string[] => [...code.match(/routeSlots?\(/g) ?? []];

describe('in a client build', () => {
  it('shows lazy pages side by side with one call, a row each', () => {
    const code = app(`${names.map(route).join('')}<footer>end</footer>`);
    expect(slots(code)).toEqual(['routeSlots(']);
    // Each row names its region and its page's key; the read takes the page from the router.
    expect(code).toContain('["./App.tsx#route:App/Docs:%2Fdocs", "./pages.tsx#Docs"]');
    expect(code).toMatch(/\$readRouteComponent\(_row\[1\]\)/);
    // The placeholders after the first are reached by the runtime, not named.
    expect(code).not.toContain('_text2');
  });

  it('still reaches what follows the pages', () => {
    const code = app(`${names.map(route).join('')}<button onClick={() => {}}>b</button>`);
    expect(slots(code)).toEqual(['routeSlots(']);
    expect(code).toMatch(/const _button = _text6\.nextSibling;/);
  });

  it('keeps a slot each for pages too few to pay for the call, or apart', () => {
    // `SHORTEST_RUN`: four side by side cost more as one call than as four slots.
    const four = app(names.slice(0, 4).map(route).join(''));
    expect(slots(four)).toEqual(Array(4).fill('routeSlot('));
    // Lazy all the same: each reads its page from the router.
    expect(four.match(/\$readRouteComponent\("\.\/pages\.tsx#\w+"\)/g)).toHaveLength(4);
    const apart = app(`${route('Home')}<p>between</p>${names.slice(1).map(route).join('')}`);
    expect(slots(apart)).toEqual(['routeSlot(', 'routeSlots(']);
  });
});

it('keeps a slot each for pages given what a bundler reads where it stands', () => {
  // Review 2026-12-04: rows held `import("./data-Home.ts")`'s and `new URL("./Home.svg", …)`'s
  // literals, which a Vite build then could not follow, losing the data module and the images.
  const props = (name: string) => `load={() => import('./data-${name}')} image={new URL('./${name}.svg', import.meta.url).href}`;
  const code = compileModules({
    ...pages,
    ...Object.fromEntries(names.map((name) => [`./data-${name}.ts`, `export const data = '${name}';`])),
    './App.tsx': `import { ${names.join(', ')} } from './pages';
      export function App() { return <main>${names.map((name) => `<${name} route="/${name.toLowerCase()}" ${props(name)} />`).join('')}</main>; }`,
  }, { routedEnvironment: 'client' })['./App.tsx']!;
  expect(slots(code)).toEqual(Array(names.length).fill('routeSlot('));
  for (const name of names) {
    expect(code).toContain(`import('./data-${name}')`);
    expect(code).toContain(`new URL('./${name}.svg', import.meta.url)`);
  }
});

it('keeps a slot each for components the module defines', () => {
  // Each names its own function, which no row can hold without reading it early.
  const code = compileModules({
    './App.tsx': `function A() { return <p>a</p>; }\nfunction B() { return <p>b</p>; }
      export function App() { return <><A route="/" /><B route="/b" /></>; }`,
  }, { routedEnvironment: 'client' })['./App.tsx']!;
  expect(code.match(/routeSlots?\(/g)).toEqual(['routeSlot(', 'routeSlot(']);
});

describe('folding', () => {
  const slot = (node: number, read: string, release: string[] = []): PendingRouteSlot => ({
    node, expression: expression(read, {}), dispose: release.map((text) => statement(text, {})),
  });
  const print = (node: unknown) => printJavaScript(node as Node, 'test.ts', '').trim().replace(/;$/, '');
  const shown = (slots: PendingRouteSlot[]) => {
    const folded = foldRouteRun(slots, {
      pages: new Map([
        ['Home', { reader: '$read', key: './Home.tsx#Home' }],
        ['Docs', { reader: '$read', key: './Docs.tsx#Docs' }],
      ]),
      regions: new Set(['region']),
      runtime: 'rt',
    });
    return folded === null ? null : {
      rows: print(folded.rows),
      read: print(folded.read('r', 'i')),
      release: folded.release('r', 'i')?.map((entry) => print(entry) + ';') ?? null,
    };
  };

  it("reads the framework calls' literals from the row, and a count from the index", () => {
    expect(shown([
      slot(0, 'rt.readPreparationScope(0, () => region("a") && show(Home, { key: region("a") }))', ['rt.releasePreparationRead(0);']),
      slot(1, 'rt.readPreparationScope(1, () => region("b") && show(Docs, { key: region("b") }))', ['rt.releasePreparationRead(1);']),
    ])).toEqual({
      rows: '[["a", "./Home.tsx#Home"], ["b", "./Docs.tsx#Docs"]]',
      read: 'rt.readPreparationScope(i, () => region(r[0]) && show($read(r[1]), { key: region(r[0]) }))',
      release: ['rt.releasePreparationRead(i);'],
    });
  });

  it('keeps every other literal where it stands', () => {
    // A bundler reads some where they stand (review 2026-12-04): a dynamic import, an asset's URL.
    expect(shown([slot(0, 'show(() => import("./a.ts"))'), slot(1, 'show(() => import("./b.ts"))')])).toBeNull();
    expect(shown([slot(0, 'new URL("./a.svg", import.meta.url)'), slot(1, 'new URL("./b.svg", import.meta.url)')])).toBeNull();
    // Nor any other call's, or a key, computed or not.
    expect(shown([slot(0, 'show("a")'), slot(1, 'show("b")')])).toBeNull();
    expect(shown([slot(0, 'other.readPreparationScope(0)'), slot(1, 'other.readPreparationScope(1)')])).toBeNull();
    expect(shown([slot(0, 'region(f("a"))'), slot(1, 'region(f("b"))')])).toBeNull();
    expect(shown([slot(0, '({ ["a"]: 1 })'), slot(1, '({ ["b"]: 1 })')])).toBeNull();
    expect(shown([slot(0, '({ "a": 1 })'), slot(1, '({ "b": 1 })')])).toBeNull();
  });

  it('refuses what a row cannot stand for', () => {
    // A name no lazy route reads, a name that is syntax, a regular expression, a different shape.
    expect(shown([slot(0, 'show(A)'), slot(1, 'show(B)')])).toBeNull();
    expect(shown([slot(0, '({ a: 1 })'), slot(1, '({ b: 1 })')])).toBeNull();
    expect(shown([slot(0, 'x.Home'), slot(1, 'x.Docs')])).toBeNull();
    expect(shown([slot(0, 'region(/a/)'), slot(1, 'region(/b/)')])).toBeNull();
    expect(shown([slot(0, 'region("a")'), slot(1, 'region("a", 1)')])).toBeNull();
    expect(shown([slot(0, 'region("a")', ['rt.releasePreparationRead(0);']), slot(1, 'region("b")')])).toBeNull();
  });
});

describe('in a server text program', () => {
  const serverApp = (routes: string) => compileModules({
    ...pages,
    './App.tsx': `import { ${names.filter((name) => routes.includes(`<${name} `)).join(', ')} } from './pages';
      export function App() { return <main>${routes}</main>; }`,
  }, { routedEnvironment: 'server', wholePages: true })['./App.tsx']!;

  it('dispatches consecutive sibling route regions via a single O(1) routeSwitch + routeRun', () => {
    const code = serverApp(`${names.map(route).join('')}<footer>end</footer>`);
    expect(code).toContain('routeSwitch');
    expect(code).toContain('_view.routeRun(');
    expect(code).toContain('new Map([');
    // Only one routeRun call and one _html template with 3 statics (no per-route show calls).
    expect(code.match(/routeRun\(/g)).toHaveLength(1);
    expect(code).not.toContain('_view.show(');
  });

  it('splits into separate runs when static content separates route regions', () => {
    const code = serverApp(`${route('Home')}${route('Docs')}<p>gap</p>${route('Blog')}${route('Shop')}`);
    expect(code.match(/routeRun\(/g)).toHaveLength(2);
    expect(code).not.toContain('_view.show(');
  });

  it('keeps a single route region on the direct show path', () => {
    const code = serverApp(route('Home'));
    expect(code).not.toContain('routeRun(');
    expect(code).not.toContain('routeSwitch');
    expect(code).toContain('_view.show(');
  });

  it('emits reactive changed predicate when a route in the run reads component state', () => {
    const code = compileModules({
      './pages.tsx': `export function Home() { return <h1>Home</h1>; }
        export function About(props: { label: string }) { return <h1>{props.label}</h1>; }`,
      './App.tsx': `import { Home, About } from './pages';
        export function App() {
          let label = 'v1';
          return <main><button onClick={() => { label = 'v2'; }}>x</button><Home route="/" /><About route="/about" label={label} /></main>;
        }`,
    }, { routedEnvironment: 'server', wholePages: true })['./App.tsx']!;
    expect(code).toContain('_view.routeRun(');
    expect(code).toContain('_routeChanged');
  });
});
