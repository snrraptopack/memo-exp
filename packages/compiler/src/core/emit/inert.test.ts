/**
 * Components whose setup runs nothing (`dom.ts`, `inert`): they clone their template and need no
 * entity, batch or build frame. `components.test.ts` and `sources.test.ts` compare their DOM with
 * the reference: "static components: …".
 */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';

const compile = (source: string) => compileModules({ './App.tsx': source })['./App.tsx']!;

/** The emitted body of `name`, up to the next top-level function. */
function component(code: string, name: string): string {
  const start = code.indexOf(`function ${name}(`);
  const end = code.indexOf('\nexport function', start + 1);
  return code.slice(start, end === -1 ? undefined : end);
}

const SETUP = /createBuildScope|createWriteBatch|registerEntity|ownSourceFrame|_update/;

describe('a component whose setup runs nothing', () => {
  it('only clones its template', () => {
    const code = compile(`export function Logo() { return <svg viewBox="0 0 10 10"><path d="M0 0h10" /></svg>; }`);
    const logo = component(code, 'Logo');
    expect(logo).not.toMatch(SETUP);
    expect(logo).toMatch(/if \(_setupOnly\d*\) return;/);
    expect(logo).toMatch(/return _clone\d*;/);
  });

  it('only clones its template in a module that loads data', () => {
    const code = compile(`
      import { $read, Group } from '@auwla/data';
      export function Note(props) { return <em>static</em>; }
      export function App() {
        const user = $read(defer('user'));
        return <Group pending={() => <i>loading</i>}><Note /><p>{user.name}</p></Group>;
      }`);
    // The module's other components keep their batch and source frame.
    expect(component(code, 'App')).toContain('ownSourceFrame');
    expect(component(code, 'Note')).not.toMatch(SETUP);
    expect(component(code, 'Note')).not.toContain('presentation');
  });

  it('keeps its setup for anything it runs or renders', () => {
    const kept = {
      statement: `export function A() { console.log('built'); return <b>a</b>; }`,
      'parameter pattern': `export function A({ label = make() }) { return <b>a</b>; }`,
      child: `function B() { return <i>b</i>; } export function A() { return <b><B /></b>; }`,
      value: `export function A(props) { return <b>{props.label}</b>; }`,
      state: `export function A() { let n = 0; return <b onClick={() => n++}>{n}</b>; }`,
    };
    for (const [what, source] of Object.entries(kept)) {
      expect({ what, setup: SETUP.test(component(compile(source), 'A')) }).toEqual({ what, setup: true });
    }
  });
});
