/**
 * Browser globals read while a component renders, in a server's build: what warns, at which place,
 * and what stays quiet because it doesn't run unguarded on the server.
 */
import { describe, expect, it } from 'bun:test';
import { compileModulesDetailed } from '../../pipeline';
import type { CompileModulesOptions } from '../../options';

const SERVER: CompileModulesOptions = { entries: ['./App.tsx'], routedEnvironment: 'server' };

function warnings(app: string, options = SERVER) {
  return compileModulesDetailed({ './App.tsx': app }, options).warnings ?? [];
}

describe('warns', () => {
  it('about a read in a component body, naming it, the component and the fixes, at its place', () => {
    const found = warnings('export function App() {\n  const width = window.innerWidth;\n  return <p>{width}</p>;\n}');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ path: './App.tsx', line: 2, column: 17 });
    expect(found[0]!.message).toStartWith('`window` is read while App renders.\nWhy: The server has no `window`');
    expect(found[0]!.explanation.code).toBe('AW-W001');
    expect(found[0]!.frame).toBe('  2 | const width = window.innerWidth;\n    |               ^');
    expect(found[0]!.message).toContain('Read it in an `$effect` or an event handler');
    expect(found[0]!.message).toContain("`typeof window !== 'undefined'`");
  });

  it.each([
    ['in markup', 'export function App() { return <p>{document.title}</p>; }', 'document'],
    ['in an attribute', 'export function App() { return <a href={location.href}>here</a>; }', 'location'],
    ['in an arrow component', 'export const App = () => <p>{innerWidth}</p>;', 'innerWidth'],
    ['in the condition itself, which runs', 'export function App() { if (window.innerWidth > 600) return <p>wide</p>; return <p>narrow</p>; }', 'window'],
    ['under typeof through a property, which reads it first', 'export function App() { return <p>{typeof window.innerWidth}</p>; }', 'window'],
    ['on the left of &&, which runs', 'export function App() { return <p>{matchMedia("(min-width: 600px)").matches && "wide"}</p>; }', 'matchMedia'],
  ])('about a read %s', (_where, app, name) => {
    expect(warnings(app).map((warning) => warning.message.slice(0, name.length + 2))).toEqual([`\`${name}\``]);
  });

  it('once for each global in a component, at its first read', () => {
    const found = warnings('export function App() { const a = window.innerWidth; const b = window.innerHeight; return <p>{a}{b}{document.title}</p>; }');
    expect(found.map((warning) => warning.message.split('`')[1])).toEqual(['window', 'document']);
  });
});

describe('stays quiet', () => {
  it.each([
    ['in an event handler', 'export function App() { return <button onClick={() => { window.scrollTo(0, 0); }}>top</button>; }'],
    ['in an $effect', 'export function App() { let width = 0; $effect(() => { width = window.innerWidth; }); return <p>{width}</p>; }'],
    ['in a function the component declares', 'export function App() { function measure() { return window.innerWidth; } return <button onClick={measure}>go</button>; }'],
    ['in a callback, which the compiler does not follow', 'export function App() { const rows = [1]; return <ul>{rows.map((row) => <li>{row}{innerWidth}</li>)}</ul>; }'],
    ['in a function outside any component', 'export function width() { return window.innerWidth; }\nexport function App() { return <p>hi</p>; }'],
    ['under typeof', "export function App() { const browser = typeof window !== 'undefined'; return <p>{String(browser)}</p>; }"],
    ['in a branch of ?:', "export function App() { return <p>{typeof window === 'undefined' ? 0 : window.innerWidth}</p>; }"],
    ['on the right of &&', "export function App() { return <p>{typeof document !== 'undefined' && document.title}</p>; }"],
    ['in an if body', "export function App() { let width = 0; if (typeof window !== 'undefined') { width = window.innerWidth; } return <p>{width}</p>; }"],
    ['in a switch case', 'export function App({ mode }: { mode: string }) { switch (mode) { case "browser": return <p>{location.href}</p>; } return <p>server</p>; }'],
    ['for a binding of the same name', 'export function App({ location }: { location: string }) { return <p>{location}</p>; }'],
    ['for a global a server has too', 'export function App() { return <p>{navigator.userAgent}</p>; }'],
  ])('about a read %s', (_where, app) => {
    expect(warnings(app)).toEqual([]);
  });

  it("in a build that isn't the server's", () => {
    const app = 'export function App() { return <p>{window.innerWidth}</p>; }';
    expect(warnings(app, { entries: ['./App.tsx'] })).toEqual([]);
    expect(warnings(app, { entries: ['./App.tsx'], routedEnvironment: 'client' })).toEqual([]);
    expect(compileModulesDetailed({ './App.tsx': app }, { entries: ['./App.tsx'] })).not.toHaveProperty('warnings');
  });
});
