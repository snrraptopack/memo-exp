/**
 * A package's code that runs where no call shows it: a getter, a conversion to text, an iterator,
 * `Symbol.hasInstance`, a proxy's traps, or a call that throws after it edited something. The
 * package was handed 80 rows, more than a boundary compares when nothing says that foreign code
 * ran (`runtime/src/mutation.ts`, `SLICE`), and each run edits another row, so none is among the
 * most recent. The page must show every edit as the listener returns (`wiki/rules.md`, rule 12).
 *
 * The click on `i` between two of them leaves nothing over from mounting, nor from the last edit.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const kit = `
  let rows, at = 0;
  // Only while the listener runs: the reference compares values, which runs a getter too.
  const edit = () => { if (document.title === 'on') rows[at++ % 40].n++; };
  function Kind() {}
  Object.defineProperty(Kind, Symbol.hasInstance, { value() { edit(); return true; } });
  export function keep(kept) { rows ??= kept; }
  export function proxyOf(object) {
    return new Proxy(object, { set(target, key, value) { target[key] = value; edit(); return true; } });
  }
  export const lib = {
    Kind, plain: 1,
    get value() { edit(); return 1; }, set value(next) { edit(); },
    nested: { get value() { edit(); return 1; } },
    toString() { edit(); return 'x'; }, valueOf() { edit(); return 1; },
    fail() { edit(); throw new Error('no'); },
    failAfter(callback) { callback(); edit(); throw new Error('no'); },
    trap: new Proxy({}, { has() { edit(); return true; }, deleteProperty() { edit(); return true; } }),
    *[Symbol.iterator]() { edit(); yield 1; },
  };
  export const broken = { get value() { edit(); throw new Error('no'); } };`;

const listeners = {
  'a getter': 'total += lib.value;',
  'a getter whose value is dropped': 'lib.value;',
  'a getter in an optional chain, dropped': 'lib?.value;',
  'a getter destructured into nothing': 'const { value: {} } = lib;',
  'a getter destructured by an assignment': 'let value; ({ value } = lib);',
  'a getter that throws': 'try { broken.value; } catch { total++; }',
  'a getter a spread copies': 'const copy = { ...lib };',
  'a setter': 'lib.value = 3;',
  'a setter in a compound assignment': 'lib.value += 3;',
  'a setter an update calls': 'lib.value++;',
  'a getter a logical assignment stops at': 'lib.value ||= 3;',
  'a template': 'text = `${lib}`;',
  'an addition that is dropped': 'lib + 1;',
  'an appending assignment': 'text += lib;',
  'a subtracting assignment': 'total -= lib;',
  'an update of the name itself': 'let copy = lib; copy++;',
  'a comparison with a number': 'if (lib == 1) total++;',
  'a property key that is read': 'const map = { x: 1 }; total += map[lib];',
  'a property key that is stored': 'const map = {}; map[lib] = 1;',
  'a property key in a literal': 'const map = { [lib]: 1 };',
  'a property key asked for with in': 'const map = { x: 1 }; if (lib in map) total++;',
  'instanceof': 'if ({} instanceof lib.Kind) total++;',
  'instanceof through a name': 'const { Kind } = lib; if ({} instanceof Kind) total++;',
  'instanceof that is dropped': 'const Kind = lib.Kind; ({}) instanceof Kind;',
  'a trap of in': 'const trap = lib.trap; if ("a" in trap) total++;',
  'a trap of delete': 'delete lib.trap.x;',
  'an iterator a list spreads': 'const copy = [...lib];',
  'an iterator destructured into nothing': 'const [, ] = lib;',
  'an iterator looped over': 'for (const one of lib) total += one;',
  'an iterator looped over for nothing': 'for (const {} of lib) total++;',
  'a call that throws': 'try { lib.fail(); } catch { total++; }',
  'a call that throws, with the error bound': 'try { lib.fail(); } catch (error) { total++; }',
  'a call that throws after it called back': 'try { lib.failAfter(() => { total++; }); } catch { total++; }',
  'a call that throws through a finally': 'try { try { lib.fail(); } finally { total++; } } catch {}',
  'a call that throws after an await': 'await null; try { lib.fail(); } catch {}',
  'a helper that reads it': 'read(lib);',
  'a helper that turns it into text': 'text = show(lib);',
  'a helper that asks instanceof': 'is({}, lib.Kind);',
  'a trap of a store in a plain field': 'proxy.name = "b";',
} as const;

/** The same through a prop, whose value no name says is a package's. */
const throughProp = {
  'a getter': 'total += box.value;',
  'a setter': 'box.value = 3;',
  'a template': 'text = `${box}`;',
  'a call that throws': 'try { box.fail(); } catch {}',
} as const;

/** Clicks `go` twice, with a click that runs no foreign code before each. */
const steps = [{ click: 'i' }, { click: 'button' }, { click: 'i' }, { click: 'button' }];

/** Every edit shows with the step that made it. */
const shown = (root: HTMLElement, step: number) => {
  const edited = [...root.querySelector('p')!.textContent].some((digit) => digit !== '0');
  expect(edited).toBe(step >= 2);
};

for (const [what, body] of Object.entries(throughProp)) {
  behaves(`foreign code no call shows, through a prop: ${what}`, {
    modules: {
      './node_modules/kit/index.js': kit,
      './Go.tsx': `
        export function Go({ box }) {
          let total = 0, text = '';
          return <button onClick={() => { document.title = 'on'; ${body} document.title = ''; }}>go</button>;
        }`,
    },
    source: `
      import { keep, lib } from 'kit';
      import { Go } from './Go';
      export function App() {
        const rows = Array.from({ length: 80 }, () => ({ n: 0 }));
        keep(rows);
        let idle = 0;
        return <main>
          <p>{rows.map((row) => row.n).join('')}</p>
          <i onClick={() => { idle++; }}>{idle}</i>
          <Go box={lib} />
        </main>;
      }`,
    steps,
    check: shown,
  });
}

for (const [what, body] of Object.entries(listeners)) {
  behaves(`foreign code no call shows: ${what}`, {
    modules: { './node_modules/kit/index.js': kit },
    source: `
      import { broken, keep, lib, proxyOf } from 'kit';
      function read(box) { return box.value; }
      function show(box) { return 'a' + box; }
      function is(one, kind) { return one instanceof kind; }
      export function App() {
        const rows = Array.from({ length: 80 }, () => ({ n: 0 }));
        keep(rows);
        const proxy = proxyOf({ name: 'a' });
        let idle = 0, total = 0, text = '';
        return <main>
          <p>{rows.map((row) => row.n).join('')}</p>
          <i onClick={() => { idle++; }}>{idle}</i>
          <button onClick={${body.includes('await') ? 'async ' : ''}() => {
            document.title = 'on';
            ${body}
            document.title = '';
          }}>go</button>
        </main>;
      }`,
    steps,
    check: shown,
  });
}
