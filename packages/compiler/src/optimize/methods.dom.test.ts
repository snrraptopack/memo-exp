/** Lowered member calls keep native order and every edit the general path shows. */
import { afterEach, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setScheduler } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../tests/harness/compilers';
import { compileModules } from '../pipeline';

const hosts: HTMLElement[] = [];
let sequence = 0;
afterEach(() => {
  clearCompiledApps();
  for (const host of hosts.splice(0)) {
    host.remove();
  }
});

function compile(source: string, optimize: boolean): string {
  return compileModules({ './App.tsx': source }, {
    runtimePath: '@auwla/runtime/testing',
    optimize,
  })['./App.tsx']!;
}

/**
 * Whether a call is observed: a compiled function's call by the edit clock (`observeCompiled`,
 * `wiki/compiler/handlers.md`), any other by a snapshot. A lowered call is observed by neither.
 */
function observes(code: string): boolean {
  // A call that may run foreign code is made by the runtime, which compares what it was handed later.
  return /observe(Mutation|Compiled|Aliases)\(|callHanded\(/.test(code);
}

async function mount(source: string, optimize: boolean) {
  const directory = join(import.meta.dirname, '../../tests/out/method-calls');
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `case-${sequence++}-${optimize ? 'optimized' : 'general'}.js`);
  writeFileSync(file, compile(source, optimize));
  const module = await import(pathToFileURL(file).href);
  setScheduler((run) => run());
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  host.append(module.App('method-calls', null));
  const click = (id: string) => host.querySelector<HTMLElement>(`#${id}`)!.click();
  return { host, click, module };
}

const modes = [
  { mode: 'optimized', optimize: true },
  { mode: 'general', optimize: false },
];

it('decides from the name at compile time, with no runtime check of the callee', () => {
  const observed = (call: string) => observes(compile(`
    import { imported } from './library';
    let total = 0;
    function make() { return []; }
    function fmt(value) { return value + 1; }
    function touch(value) { value.seen = true; return value; }
    export function App() {
      let items = [{ n: 1 }];
      return <p onClick={() => { ${call}; }}>{items.length}</p>;
    }
  `, true));

  // Reading methods stay plain calls, with a callback that reads, calls a host
  // function, uses a known method, or calls the program's own pure function.
  expect(observed('items.slice(1)')).toBe(false);
  expect(observed('items.map((item) => item.n * 2)')).toBe(false);
  expect(observed('items.map((item) => String(item.n))')).toBe(false);
  expect(observed('items.filter((item) => { let seen = item.n; seen++; return seen > 1; })')).toBe(false);
  expect(observed('items.filter((item) => `${item.n}`.includes("1"))')).toBe(false);
  expect(observed('items.map((item) => fmt(item.n))')).toBe(false);
  // Writing a plain name edits no object, and that write reports itself.
  expect(observed('items.map((item) => { total += item.n; return item; })')).toBe(false);

  // An inline callback that edits what it receives reports the edit itself, as does a compiled
  // function it calls (`wiki/compiler/handlers.md`): the method stays a plain call. A callback that
  // is not inline keeps the general observation.
  expect(observed('items.map((item) => { item.n++; return item; })')).toBe(false);
  expect(observed('items.map((item) => touch(item))')).toBe(false);
  expect(observed('items.map(touch)')).toBe(true);

  // A known method only reads its arguments, whatever its receiver.
  expect(observed('[1].concat(items)')).toBe(false);
  expect(observed('make().concat(items)')).toBe(false);
  expect(observed('const out = []; out.push(items)')).toBe(false);
  // On a receiver a global factory made, the name still decides: `items` is not observed, and
  // `concat` keeps nothing (`handlers/foreign-values.ts`, `handsToForeign`).
  const foreignReceiver = compile(`
    export function App() {
      let items = [{ n: 1 }];
      return <p onClick={() => { unknownFactory().concat(items); }}>{items.length}</p>;
    }
  `, true);
  expect(foreignReceiver).not.toMatch(/\(\) => items\]/);
  expect(foreignReceiver).not.toMatch(/observe(Mutation|Aliases)\([^)]*\)\.finish\(unknownFactory\(\)/);

  // A host function does not edit what it is given.
  expect(observed('clearInterval(items)')).toBe(false);
  expect(observed('console.log(items)')).toBe(false);
  expect(observed('JSON.stringify(items)')).toBe(false);
  expect(observed('setTimeout(() => { items.length = 0; }, 0)')).toBe(false);
  // A library or an unknown global might, and so might a host function's name rebound here.
  expect(observed('unknownGlobal(items)')).toBe(true);
  expect(observed('Object.assign(items, {})')).toBe(true);
  expect(observed('const clearInterval = touch; clearInterval(items)')).toBe(true);

  // An unknown method, and a known name on an object from elsewhere.
  expect(observed('items.unfamiliar()')).toBe(true);
  expect(observed('other.map(items)')).toBe(true);
  expect(observed('imported.fill(items, 0)')).toBe(true);

  const output = compile(`
    export function App() {
      let items = [1];
      return <p onClick={() => { items.slice(1); items.push(2); }}>{items.length}</p>;
    }
  `, true);
  expect(output).toContain('.slice(1)');
  expect(output).toMatch(/\.editArray\([^;]*, "push", \[2\], /);
  for (const check of ['Array.prototype', 'getOwnPropertyDescriptor', 'observeMethod']) {
    expect(output).not.toContain(check);
  }
});

it('trusts no name the module itself gives another meaning', () => {
  const observed = (setup: string) => observes(compile(`
    ${setup}
    export function App() {
      let items = [1];
      return <p onClick={() => { items.slice(1); }}>{items.length}</p>;
    }
  `, true));

  expect(observed('')).toBe(false);
  expect(observed('class Rows { slice() {} }')).toBe(true);
  expect(observed('const rows = { slice() {} };')).toBe(true);
  expect(observed('const rows = { slice: () => {} };')).toBe(true);
  expect(observed('const rows = {}; rows.slice = run;')).toBe(true);
  expect(observed("Object.defineProperty(target, 'slice', { value() {} });")).toBe(true);
  // A data field of the same name defines no method.
  expect(observed("const query = { slice: 'all' };")).toBe(false);
});

it('leaves the general path observing every call', () => {
  const output = compile('export function App() { let a = [1]; return <p onClick={() => { a = a.slice(1); }}>{a.length}</p>; }', false);
  expect(output).toContain('observeMutation(');
  expect(output).not.toContain('editArray');
});

it.each(modes)('updates for native array calls on state, read-only and editing ($mode)', async ({ optimize }) => {
  const { host, click } = await mount(`
    export function App() {
      let items = [{ id: 1 }, { id: 2 }, { id: 3 }];
      return <main>
        <ul>{items.map((item) => <li key={item.id}>{item.id}</li>)}</ul>
        <button id="drop" onClick={() => { items = items.slice(1); }}>drop</button>
        <button id="reverse" onClick={() => { items.reverse(); }}>reverse</button>
        <button id="push" onClick={() => { items.push({ id: 9 }); }}>push</button>
        <button id="sort" onClick={() => { items.sort((a, b) => a.id - b.id); }}>sort</button>
      </main>;
    }
  `, optimize);
  const text = () => host.querySelector('ul')!.textContent;
  expect(text()).toBe('123');
  click('reverse');
  expect(text()).toBe('321');
  click('push');
  expect(text()).toBe('3219');
  click('sort');
  expect(text()).toBe('1239');
  click('drop');
  expect(text()).toBe('239');
});

it.each(modes)('shows edits by an overridden method and by an effectful callback ($mode)', async ({ optimize }) => {
  const { host, click } = await mount(`
    export function App() {
      let items = [{ n: 1 }, { n: 2 }];
      const special = [{ n: 5 }];
      special.slice = function () { this[0].n++; return []; };
      return <main>
        <p>{items.map((item) => item.n).join(',')}|{special[0].n}</p>
        <button id="bump" onClick={() => { items.map((item) => { item.n *= 10; return item; }); }}>bump</button>
        <button id="special" onClick={() => { special.slice(); }}>special</button>
      </main>;
    }
  `, optimize);
  const text = () => host.querySelector('p')!.textContent;
  expect(text()).toBe('1,2|5');
  click('bump');
  expect(text()).toBe('10,20|5');
  click('special');
  expect(text()).toBe('10,20|6');
});

it.each(modes)('evaluates receiver, method, arguments and call in native order ($mode)', async ({ optimize }) => {
  const { module, click } = await mount(`
    export const log = [];
    export function App() {
      let items = [1, 2, 3];
      const holder = { get list() { log.push('receiver'); return items; } };
      const at = (value) => { log.push('argument'); return value; };
      return <main>
        <p>{items.length}</p>
        <button id="go" onClick={() => { items = holder.list.slice(at(1)); log.push('done'); }}>go</button>
      </main>;
    }
  `, optimize);
  click('go');
  expect(module.log).toEqual(['receiver', 'argument', 'done']);
});

/** The optimized output for a handler that makes `call` on a list of records. */
function handlerCalling(call: string): string {
  return compile(`
    export function App() {
      let rows = [{ n: 1 }];
      let total = 0;
      let last = null;
      return <main>
        <button onClick={() => { ${call} }}>go</button>
        <p>{rows[0].n}:{total}</p>
      </main>;
    }
  `, true);
}

it('observes no call whose callback only writes plain names', () => {
  expect(handlerCalling('rows.forEach((row) => { total += row.n; });')).not.toMatch(/observe(Mutation|Aliases)/);
  expect(handlerCalling('rows.forEach((row) => { last = row; });')).not.toMatch(/observe(Mutation|Aliases)/);
});

it('observes no direct call of a function that only writes plain names', () => {
  const program = (setup: string, call: string) => compile(`
    export function App() {
      let rows = [{ n: 1 }];
      let total = 0;
      ${setup}
      return <main><button onClick={() => { ${call} }}>go</button><p>{rows[0].n}:{total}</p></main>;
    }
  `, true);
  expect(observes(program('const pick = (n) => { total = n; };', 'pick(rows[0].n);'))).toBe(false);
  // A compiled function's call is observed by the edit clock; a reassigned name's by a snapshot.
  expect(program('const edit = (row) => { row.n = 2; };', 'edit(rows[0]);')).toContain('observeCompiled(');
  expect(program('let pick = (n) => { total = n; }; pick = window.other;', 'pick(rows[0]);')).toContain('observeMutation(');
});

// What each statement shows is compared with the reference in `tests/cases/state-and-derived.builders.test.ts`.
it('asks the edit clock, not a snapshot, whether a statement of compiled calls built a value', () => {
  const program = (helpers: string, statement: string) => compile(`
    ${helpers}
    export function App({ sent }) {
      const written = [];
      ${statement}
      return <main onClick={() => { written.push(1); }}>{rows.length}</main>;
    }
  `, true);
  const own = 'function rowsOf(list) { return list.map((entry) => ({ entry, day: dayOf(entry) })); } function dayOf(entry) { return new Date(entry.at).toLocaleDateString(); }';

  expect(program(own, 'const rows = rowsOf([...sent, ...written]);')).not.toContain('observeMutation(');
  expect(program(own, 'const rows = rowsOf([...sent, ...written]);')).toContain('observeCompiled(');
  // Nobody compiled this function, and nothing reports what it edits.
  expect(program('const rowsOf = window.rowsOf;', 'const rows = rowsOf([...sent, ...written]);')).toContain('observeMutation(');
  // Nor what the statement edits itself, while the component is set up.
  expect(program(own, 'const rows = rowsOf(written); const size = written.push(rowsOf(sent));')).toContain('observeMutation(');
});

// Compared with the reference in `tests/cases/state-and-derived.test.ts`. Here for the
// several writes sharing a store, which is what this file optimizes.
it.each(modes)('throws for a write before the declaration, with several writes sharing a store ($mode)', async ({ optimize }) => {
  const { host, click } = await mount(`
    const seen = { name: '' };
    export function App() {
      const early = () => { try { n = 5; } catch (error) { seen.name = error.name; } };
      early();
      let n = 1;
      return <main>
        <button id="a" onClick={() => { n = 2; }}>a</button>
        <button id="b" onClick={() => { n = 3; }}>b</button>
        <p>{seen.name}:{n}</p>
      </main>;
    }
  `, optimize);
  const text = () => host.querySelector('p')!.textContent;
  expect(text()).toBe('ReferenceError:1');
  click('a');
  expect(text()).toBe('ReferenceError:2');
  click('b');
  expect(text()).toBe('ReferenceError:3');
});

it('keeps a large site expression holding an await where it was written', () => {
  const big = 'n, n + 1, n + 2, n + 3, n + 4, n + 5, n + 6';
  const program = (first: string, asynchronous: string) => compile(`
    export ${asynchronous} function App() {
      let n = 1;
      return <main><button onClick={() => { n++; }}>go</button><p>{[${first}${big}].join('')}</p></main>;
    }
  `, true);
  expect(program('', '')).toContain('_evaluate');
  expect(program('await Promise.resolve(n), ', 'async')).not.toContain('_evaluate');
});

it('observes a call on a ref unless the ref can only hold a node', () => {
  const observed = (setup: string, attribute: string, tag = 'input') => observes(compile(`
    ${tag === 'Comp' ? 'function Comp(props) { props.ref({ focus() {} }); return <i />; }' : ''}
    export function App() {
      ${setup}
      return <main><${tag} ${attribute} /><button onClick={() => { el?.focus(); }}>go</button></main>;
    }
  `, true));

  expect(observed('let el;', 'ref={el}')).toBe(false);
  expect(observed('let el = null;', 'ref={el}')).toBe(false);
  expect(observed('let el = undefined;', 'ref={el}')).toBe(false);

  // These can hold something other than a node.
  expect(observed('let el = { focus() {} };', 'ref={el}')).toBe(true);
  expect(observed('let el; el = { focus() {} };', 'ref={el}')).toBe(true);
  expect(observed('let el; const set = () => { el = { focus() {} }; };', 'ref={el}')).toBe(true);
  expect(observed('let el; let other;', 'ref={[el, other]}')).toBe(true);
  expect(observed('let el;', 'ref={el}', 'Comp')).toBe(true);
});

it('observes nothing for a method of a tracked handle, but does for its payload', () => {
  const observed = (imported: string, tracked: string, call: string) => observes(compile(`
    ${imported}
    export function App() {
      const items = $fetch('/items');
      const handle = ${tracked};
      return <main><button onClick={() => { ${call} }}>go</button><p>{handle.refreshing ? 'y' : 'n'}</p></main>;
    }
  `, true));

  const data = "import { $fetch, $track } from '@auwla/data';";
  expect(observed(data, '$track(items)', 'handle.refresh();')).toBe(false);
  expect(observed("import { $fetch, $track as watch } from '@auwla/data';", 'watch(items)', 'handle.refresh();')).toBe(false);

  // A known edit of the payload reports itself; an unknown method of it is observed.
  expect(compile(`
    ${data}
    export function App() {
      const items = $fetch('/items');
      const handle = $track(items);
      return <main><button onClick={() => { handle.data.push(1); }}>go</button><p>{handle.refreshing ? 'y' : 'n'}</p></main>;
    }
  `, true)).toContain('editArray(');
  expect(observed(data, '$track(items)', 'handle.data.touch();')).toBe(true);
  expect(observed(data, '$track(items)', 'handle.refresh(items);')).toBe(true);
  // A function of the program with that name is not the framework's.
  expect(observed("import { $fetch } from '@auwla/data'; function $track(value) { return { refresh() { value.n = 1; }, refreshing: false }; }", '$track(items)', 'handle.refresh();')).toBe(true);
});

it('does not watch a step of a derived value that can edit nothing', () => {
  const observed = (body: string) => observes(compile(`
    export function App() {
      let search = 'A';
      let rows = [{ n: 1, title: 'a' }];
      ${body}
      return <main><button onClick={() => { search = 'B'; rows = []; }}>go</button><p>{String(q)}</p></main>;
    }
  `, true));

  // Reading what it was suspected of building.
  expect(observed("const q = search.toLowerCase(); const shown = rows.filter((row) => row.title.includes(q));")).toBe(false);
  // A timer's callback runs after the step.
  expect(observed('let q = 0; const timer = setInterval(() => { q++; }, 1000);')).toBe(false);
  expect(observed('let q = rows.length; console.log(q);')).toBe(false);

  // These really can build it.
  expect(observed('let q = 0; rows.forEach((row) => { q += row.n; });')).toBe(true);
  expect(observed('let q = 0; Array.from(rows, (row) => { q += row.n; });')).toBe(true);
  expect(observed('let q = { n: 0 }; rows.forEach((row) => { q.n += row.n; });')).toBe(true);
  expect(observed('let q = { n: 0 }; JSON.stringify(rows, (key, value) => { q.n++; return value; });')).toBe(true);
  expect(observed('let q = { n: 0 }; const touch = (value) => { value.n = 1; }; touch(q);')).toBe(true);
  expect(observed('let q = { n: 0 }; unknownGlobal(q);')).toBe(true);
});

it('reports an inline callback\'s edits where they happen, and observes a callback it cannot see', async () => {
  // An inline callback reports what it edits through its parameter or an alias of it
  // (`wiki/compiler/handlers.md`), so the method itself is a plain call. Before, the whole call
  // was snapshotted because the callback could edit what it received.
  const reported = (call: string) => {
    const output = handlerCalling(call);
    return output.includes('mutationTarget(') && !observes(output);
  };
  expect(reported('rows.forEach((row) => { total += 1; row.n = 2; });')).toBe(true);
  expect(reported('rows.forEach((row) => { last = row; last.n = 2; });')).toBe(true);
  expect(reported('rows.forEach((row) => { [row.n] = [2]; });')).toBe(true);
  expect(handlerCalling('rows.forEach(window.visit);')).toContain('callHanded(');

  const { host, click } = await mount(`
    export function App() {
      let rows = [{ n: 1 }];
      return <main><button id="go" onClick={() => rows.forEach((row) => { [row.n] = [row.n + 1]; })}>go</button><p>{rows[0].n}</p></main>;
    }`, true);
  click('go');
  expect(host.querySelector('p')!.textContent).toBe('2');
});

it.each(modes)('keeps a getter-returned object reactive after reverse stores it as data ($mode)', async ({ optimize }) => {
  const { host, click } = await mount(`
    const added = { id: 10 };
    const items = [{ id: 0 }, { id: 1 }];
    const prime = { count: 0 };
    Object.defineProperty(items, 0, {
      get: () => added,
      set() {},
      configurable: true,
    });
    export function App() {
      return <main><p>{items[1].id}</p>
        <button id="reverse" onClick={() => { prime.count++; items.reverse(); }}>reverse</button>
        <button id="edit" onClick={() => { added.id++; }}>edit</button>
      </main>;
    }
  `, optimize);
  expect(host.querySelector('p')!.textContent).toBe('1');
  click('reverse');
  expect(host.querySelector('p')!.textContent).toBe('10');
  click('edit');
  expect(host.querySelector('p')!.textContent).toBe('11');
});
