/**
 * The ways a package's code gets into a program (`features/handlers/foreign-values.ts`,
 * `foreignSources`). A static import that names it was the only one the compiler counted until
 * 2026-12-24. A program that took a package in by `import('lib')`, or only passed one on
 * (`export { make } from 'lib'`), was compiled as one with no foreign code, so what the package
 * changed later did not show.
 *
 * Each program here has one package and nothing else foreign, as any other foreign code would
 * hide the fault. The package is a `data:` module, which the compiler never sees. It keeps the row
 * it is handed and edits it in a later call, and counts in a closure no snapshot sees. `make` gives
 * each run its own, since both runs of a case load the same module.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

// As base64: Bun on Windows finds no exports in a percent-encoded one of this length.
const PACKAGE = `data:text/javascript;base64,${btoa(`
  export function make() {
    let kept = null;
    let calls = 0;
    return {
      keep(value) { kept = value; },
      poke() { calls++; kept.count++; },
      calls() { return calls; },
    };
  }
  export default make;
`)}`;

/** The row and the package's own count, after mount, the load, `keep`, and two calls of `poke`. */
const shown = ['1:-', '1:0', '1:0', '2:1', '3:2'];

function entersBy(name: string, program: {
  /** Module code before the component. */
  readonly before?: string;
  /** What the load button does, which leaves the package's object in `sdk`. */
  readonly load: string;
  readonly modules?: Record<string, string>;
}): void {
  behaves(`foreign entries: ${name}`, {
    ...(program.modules === undefined ? {} : { modules: program.modules }),
    source: `
      ${program.before ?? ''}
      let sdk = null;
      export function App() {
        const rows = [{ count: 1 }];
        return (
          <main>
            <p>{rows[0].count}:{sdk === null ? '-' : sdk.calls()}</p>
            {sdk === null ? null : <i>loaded</i>}
            <button id="load" onClick={async () => { ${program.load} }}>load</button>
            <button id="keep" onClick={() => { sdk.keep(rows[0]); }}>keep</button>
            <button id="poke" onClick={() => { sdk.poke(); }}>poke</button>
          </main>
        );
      }`,
    steps: [{ click: '#load', until: 'i' }, { click: '#keep' }, { click: '#poke' }, { click: '#poke' }],
    check: (root, index) => {
      expect(root.querySelector('p')!.textContent).toBe(shown[index]!);
    },
  });
}

entersBy('an awaited import()', { load: `sdk = (await import('${PACKAGE}')).make();` });
entersBy('import() then a callback', { load: `import('${PACKAGE}').then((lib) => { sdk = lib.default(); });` });
entersBy('import() destructured', { load: `const { make } = await import('${PACKAGE}'); sdk = make();` });
entersBy('import() inside Promise.all', { load: `const [lib] = await Promise.all([import('${PACKAGE}')]); sdk = lib.make();` });
entersBy('import() of a name worked out as it runs', {
  before: `const address = '${PACKAGE}';`,
  load: 'sdk = (await import(address)).make();',
});
entersBy('import() in a function that returns it', {
  before: `const open = () => import('${PACKAGE}');`,
  load: 'sdk = (await open()).make();',
});
entersBy('import() in another module of the program', {
  modules: { './kit.ts': `export async function open() { return (await import('${PACKAGE}')).make(); }` },
  before: `import { open } from './kit';`,
  load: 'sdk = await open();',
});
entersBy('import() of a module of the program that holds a package\'s value', {
  modules: { './kit.ts': `import { make } from '${PACKAGE}'; export const made = make();` },
  load: `sdk = (await import('./kit')).made;`,
});

entersBy('a name another module forwards', {
  modules: { './kit.ts': `export { make } from '${PACKAGE}';` },
  before: `import { make } from './kit';`,
  load: 'sdk = make();',
});
entersBy('a star another module forwards, through a second one', {
  modules: { './kit.ts': `export * from './deep';`, './deep.ts': `export * from '${PACKAGE}';` },
  before: `import { make } from './kit';`,
  load: 'sdk = make();',
});
entersBy('a namespace another module forwards', {
  modules: { './kit.ts': `export * as lib from '${PACKAGE}';` },
  before: `import { lib } from './kit';`,
  load: 'sdk = lib.make();',
});
entersBy('a namespace import of a module that forwards it', {
  modules: { './kit.ts': `export { make } from '${PACKAGE}';` },
  before: `import * as kit from './kit';`,
  load: 'sdk = kit.make();',
});
entersBy('an unnamed default made of it', {
  modules: { './kit.ts': `import { make } from '${PACKAGE}'; export default { open: make };` },
  before: `import kit from './kit';`,
  load: 'sdk = kit.open();',
});
