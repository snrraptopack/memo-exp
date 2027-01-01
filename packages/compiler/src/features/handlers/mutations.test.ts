import { afterEach, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setScheduler } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../../tests/harness/compilers';
import { compileModules } from '../../pipeline';

let sequence = 0;
afterEach(clearCompiledApps);

it('observes descriptor and prototype edits without invoking an unused getter', async () => {
  const { root, module } = await compile(`const item = Object.create({ count: 1 });
    Object.defineProperty(item, 'unused', { get() { throw Error('unused'); } });`,
    `Object.setPrototypeOf(item, { count: 3 });
     Object.defineProperty(item, 'other', { value: 7, configurable: true });
     Reflect.deleteProperty(item, 'other');`);
  root.querySelector('button')!.click();
  expect(root.querySelector('p')!.textContent).toBe('3:-');
  expect(module.log).toEqual([]);
});

it('hands over an imported value passed to an unknown call, but not to a framework call', () => {
  const output = compileModules({
    './App.tsx': 'export const items = []; export function App() { return <p>{items.length}</p>; }',
    './main.ts': `import { mount } from '@auwla/runtime';
      import { App, items } from './App';
      record(items);
      mount('root', App);`,
  });

  expect(output['./main.ts']).toMatch(/callHanded\(_MD\.calleeOf\(record, true\), \[[\w$]+\(\)\], \[0\], false\)/);
  expect(output['./main.ts']).toContain(`mount('root', App)`);
});

// The runtime compares what crossed once, as the handler ends, so nothing is observed around such a call.
it("observes nothing around a call of a package's value, here or through an import, and only around others", () => {
  const output = compileModules({
    './store.ts': `import { createStore } from 'zustand/vanilla';
      export const store = createStore(() => ({ count: 0 }));
      export const plain = { count: 0, add() { this.count++; } };`,
    './App.tsx': `import { createStore } from 'zustand/vanilla';
      import { store, plain } from './store';
      const local = createStore(() => ({ n: 0 }));
      const alias = local;
      export function App() {
        return <main><p>{store.getState().count}:{local.getState().n}:{alias.getState().n}:{plain.count}</p>
          <button onClick={() => { store.setState((s) => ({ count: s.count + 1 })); alias.setState(() => ({ n: 1 })); plain.add(); }}>+</button></main>;
      }`,
    './main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
  });
  const app = output['./App.tsx']!;
  expect(app).toMatch(/callHanded\(_MD\.methodOf\(store, "setState", true\), /);
  expect(app).toMatch(/callHanded\(_MD\.methodOf\(alias, "setState", true\), /);
  expect(app).not.toContain('observeMutation');
  expect(app).toMatch(/observeAliases\(\[plain\]\)\.finish\(plain\.add/);
});

// A value that may be a request's is read through the data layer. That is around the call, and no part of it. Passing the
// data layer's module on as a value also kept all of it in an app's first download: sockets, live data and streams.
it.each([
  ['a value', 'const first = parts.at(0).box(); total = first.inner().size;', 'first', 'inner'],
  ['a chain', 'const board = navigator.clipboard; board.writeText(text).then(() => { total = 1; });', 'board', 'writeText'],
  ['a pattern', 'for (const part of parts) { const { top } = part.getBoundingClientRect(); total += top; }', 'part', 'getBoundingClientRect'],
  ['a declaration', '', 'lib', 'parts'],
])('hands over the call the program makes, not the read around it: %s', (_, body, receiver, method) => {
  const output = compileModules({
    './App.tsx': `import { $fetch } from '@auwla/data';
      import { lib } from 'lib';
      export function App() {
        let total = 0;
        let text = 'a';
        const parts = lib.parts();
        const user = $fetch('/me');
        return <main><p>{total}{text}{user.name}</p><button onClick={() => { ${body} }}>go</button></main>;
      }`,
    './main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
  });
  const app = output['./App.tsx']!;
  expect(app).toContain(`_MD.methodOf(_data.readSourceValue(${receiver}), "${method}"`);
  expect(app).not.toMatch(/(?:methodOf|calleeOf)\(_(?:data|MD)[,)]/);
});

it('hands a call the names nobody has a clock for as they are, unless one becomes something else', () => {
  const output = compileModules({
    './draw.ts': `export function draw(board, items) {
      const pen = board.getContext('2d');
      let color = items[0];
      for (const item of items) { pen.fillRect(item, 0, 1, 1); }
      color = items[1];
      pen.mark(color);
    }`,
  })['./draw.ts']!;
  expect(output).toContain(`observeAliases([board]).finish(board.getContext('2d'))`);
  expect(output).toContain('observeAliases([pen, item]).finish(pen.fillRect(item, 0, 1, 1))');
  // The call may run while `color` is given another value, so it is read again after it.
  expect(output).toMatch(/observeMutation\(\[\(\) => pen, \(\) => color\], .*\)\.finish\(pen\.mark\(color\)\)/);
});

it('registers an optional call\'s arguments in the call, and what it names around it where its receiver needs that', () => {
  const emitted = (call: string) => compileModules({
    './App.tsx': `import sdk from 'sdk';
      import { box } from './box';
      export function App() {
        const rows = [{ id: 1 }];
        return <button onClick={() => { ${call} }}>{rows[0].id}{box.count}</button>;
      }`,
    './box.ts': `import { install } from 'sdk'; export const box = { count: 0 }; install(box);`,
  }, { entries: ['./App.tsx'] })['./App.tsx']!;

  for (const call of ['sdk?.log(rows[0].id);', 'sdk.log?.(rows[0].id);', '(sdk?.log)(rows[0].id);', 'window.analytics?.track(rows[0].id);']) {
    expect(emitted(call)).toMatch(/_MD\.calledOptional\(.*\(\.\.\._MD\.handedArguments\(\[rows\[0\]\.id\], \[0\], true\)\), true\)/);
    expect(emitted(call)).not.toContain('aroundHanded');
  }
  // Only what is named around the call registers `box`: a wrapper on it would end the chain.
  for (const call of ['box.tick?.(rows[0].id);', 'box?.tick(rows[0].id);']) {
    expect(emitted(call)).toMatch(/_MD\.aroundHanded\((?:rows, box|box, rows)\)\.finish\(box/);
    expect(emitted(call)).not.toContain('calledOptional');
  }
});

it('treats a name filled in later as foreign code\'s, unless it may hold the program\'s own object', () => {
  const emitted = (declared: string, call: string) => compileModules({
    './App.tsx': `import lib from 'lib';
      import { late } from './late';
      const own = { n: 0, log() {} };
      ${declared}
      export function App() {
        const rows = [{ id: 1 }];
        return <button onClick={() => { ${call} }}>{rows[0].id}{own.n}{late}</button>;
      }`,
    './late.ts': `import lib from 'lib'; export let late = null; export function load() { late = lib; }`,
  }, { entries: ['./App.tsx'] })['./App.tsx']!;

  for (const declared of [
    'let sdk = null; export function load() { sdk = lib; }',
    'let sdk; export function load() { sdk = lib.make(); }',
    'let sdk = false; export function load(ready) { if (ready) sdk = window.analytics; else sdk = null; }',
  ]) {
    expect(emitted(declared, 'sdk?.log(rows[0].id);')).toContain('calledOptional');
  }
  // Decided where the program's own module defines it.
  expect(emitted('', 'late?.log(rows[0].id);')).toContain('calledOptional');
  for (const declared of [
    'let sdk = null; export function load(mine) { sdk = mine ? own : lib; }',
    'let sdk = own; export function load() { sdk = lib; }',
    'let sdk = null; export function load(given) { sdk = given; }',
    'let sdk = lib; export function load() { [sdk] = [own]; }',
  ]) {
    expect(emitted(declared, 'sdk?.log(rows[0].id);')).not.toContain('calledOptional');
  }
});

// A module's plan and the component's meet on `sdk.log(rows[0].id)`: until 2026-12-24 the second
// did not know the call was already handed over, and wrapped the runtime's own call in another.
it('makes a call once when a module\'s value and a component\'s are both in it', () => {
  const emitted = (call: string) => compileModules({
    './App.tsx': `import lib from 'lib';
      let sdk = null;
      export function load() { sdk = lib; }
      export function App() {
        const rows = [{ id: 1 }];
        return <button onClick={() => { ${call} }}>{rows[0].id}</button>;
      }`,
  }, { entries: ['./App.tsx'] })['./App.tsx']!;

  expect(emitted('sdk.log(rows[0].id);').match(/callHanded/g)).toHaveLength(1);
  expect(emitted('sdk?.log(rows[0].id);').match(/calledOptional/g)).toHaveLength(1);
});

async function compile(body: string, handlers: string) {
  const code = compileModules({ './App.tsx': `export const log = []; export let run;
    export function App() { ${body}
      run = () => { ${handlers} };
      return <main><p>{item.count}:{item.other ?? '-'}</p><button onClick={run}>run</button></main>;
    }` }, { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
  return open(code);
}

async function open(code: string) {
  const directory = join(import.meta.dirname, '../../../tests/out/mutation-unit');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `case-${sequence++}.js`);
  writeFileSync(path, code);
  const module = await import(pathToFileURL(path).href);
  setScheduler((run) => run());
  const root = module.App('mutations', null) as HTMLElement;
  return { root, module };
}

it('gives an effect what is derived from the rows that a library has just changed for it', async () => {
  const code = compileModules({ './App.tsx': `
    const lib = new Function('return { bump(row) { row.n++; } }')();
    const rows = [{ n: 3 }, { n: 1 }];
    const total = rows.reduce((sum, row) => sum + row.n, 0);
    export function App() {
      let n = 0;
      let done = 0;
      let seen = '';
      $effect(() => {
        if (n === done) return;
        done = n;
        lib.bump(rows[0]);
        const first = total;
        lib.bump(rows[1]);
        seen = first + ' ' + total;
      });
      return <main><p>{seen}</p><button onClick={() => { n++; }}>go</button></main>;
    }` }, { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
  const { root } = await open(code);
  const shown = [];
  for (let click = 0; click < 2; click++) {
    root.querySelector('button')!.click();
    shown.push(root.querySelector('p')!.textContent);
  }
  expect(shown).toEqual(['5 6', '7 8']);
});

it('keeps the receiver of a parenthesized optional method foreign code is handed through', async () => {
  // `(sdk?.methods.send)(…)` calls `send` on `sdk.methods` when the chain does not stop, and when
  // it stops still evaluates the arguments before failing: the call stays the program's own, its
  // arguments registered once evaluated (`foreign-crossings.ts`, `mayShortCircuit`). The case
  // harness's reference drops this receiver, so it is checked here.
  const { root } = await compile(`const item = { count: 0 };
    const sdk = new Function('return { methods: { tag: 7, send(value) { return this.tag; } } };')();
    const none = new Function('return null;')();`,
    `let reached = 0;
     try { (none?.methods.send)(reached++); } catch { }
     item.count = (sdk?.methods.send)(item) + reached;`);
  root.querySelector('button')!.click();
  expect(root.querySelector('p')!.textContent).toBe('8:-');
});

it('does not make an effect depend on state it only edits', async () => {
  // The effect pushes to `log` through a helper; a click elsewhere pushes again. Reading `log` to
  // run `log.push` is not a read of it, so the click must not run the effect again.
  const code = compileModules({ './App.tsx': `export const log = [];
    function note(event) { log.push(event); }
    function Watcher() {
      $effect(() => { countRun(); note('watched'); });
      return <p>watching</p>;
    }
    export function App() { return <main><Watcher /><button onClick={() => note('clicked')}>add</button></main>; }` },
  { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
  // The edit's receiver is read untracked; nothing else changes.
  expect(code).toContain('editArray(_MD.untracked(_read_log), "push"');
  const directory = join(import.meta.dirname, '../../../tests/out/mutation-unit');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `case-${sequence++}.js`);
  writeFileSync(path, code);
  const module = await import(pathToFileURL(path).href);
  setScheduler((run) => run());
  // Counted outside the compiled code: a global it wrote would be state the effect reads.
  let runs = 0;
  (globalThis as { countRun?: () => void }).countRun = () => { runs++; };
  const root = module.App('edits-not-reads', null) as HTMLElement;
  document.body.append(root);
  await Bun.sleep(20);
  expect(runs).toBe(1);

  root.querySelector('button')!.click();
  await Bun.sleep(20);
  expect(module.log).toEqual(['watched', 'clicked']);
  expect(runs).toBe(1);
  root.remove();
});

it('does not make an effect depend on state it only edits with Object.assign', async () => {
  // A page that starts a ride over as it opens, and a timer that moves it on: each step started it over.
  const code = compileModules({ './App.tsx': `export const ride = { metres: 198, turn: 0 };
    function begin() { Object.assign(ride, { metres: 198, turn: 0 }); }
    function Page() {
      $effect(() => { begin(); });
      return <p>{ride.metres}</p>;
    }
    export function App() { return <main><Page /><button onClick={() => { ride.metres -= 8; }}>go</button></main>; }` },
  { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
  const directory = join(import.meta.dirname, '../../../tests/out/mutation-unit');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `case-${sequence++}.js`);
  writeFileSync(path, code);
  const module = await import(pathToFileURL(path).href);
  setScheduler((run) => run());
  const root = module.App('assign-not-read', null) as HTMLElement;
  document.body.append(root);
  await Bun.sleep(20);
  for (const metres of ['190', '182']) {
    root.querySelector('button')!.click();
    await Bun.sleep(20);
    expect(root.querySelector('p')!.textContent).toBe(metres);
  }
  root.remove();
});

it('keeps an effect following state it reads after it also writes it', async () => {
  // Its own push must not run it again, but a later push by anything else must.
  const code = compileModules({ './App.tsx': `export const log = [];
    function Watcher() {
      $effect(() => { seen(log.length); if (log.length === 1) log.push('auto'); });
      return <p>watching</p>;
    }
    export function App() { return <main><Watcher /><button onClick={() => log.push('clicked')}>add</button></main>; }` },
  { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
  const directory = join(import.meta.dirname, '../../../tests/out/mutation-unit');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `case-${sequence++}.js`);
  writeFileSync(path, code);
  const module = await import(pathToFileURL(path).href);
  setScheduler((run) => run());
  const lengths: number[] = [];
  (globalThis as { seen?: (length: number) => void }).seen = (length) => { lengths.push(length); };
  const root = module.App('reads-and-writes', null) as HTMLElement;
  document.body.append(root);
  await Bun.sleep(20);
  for (let click = 0; click < 2; click++) {
    root.querySelector('button')!.click();
    await Bun.sleep(20);
  }
  expect(module.log).toEqual(['clicked', 'auto', 'clicked']);
  expect(lengths).toEqual([0, 1, 3]);
  root.remove();
});

it('evaluates a computed key once, before the RHS, retaining postfix results', async () => {
  const { root, module } = await compile(`const item = { count: 1 };
    const key = { [Symbol.toPrimitive]() { log.push('key'); return 'count'; } };`,
    `const old = item[key]++; log.push(old); item[key] = (log.push('rhs'), 4);`);
  root.querySelector('button')!.click();
  expect(root.querySelector('p')!.textContent).toBe('4:-');
  expect(module.log).toEqual(['key', 1, 'key', 'rhs']);
});

it('preserves short circuit member assignments and setter receivers', async () => {
  const { root, module } = await compile(`const item = { n: 1,
    get count() { log.push('get'); return this.n; },
    set count(value) { log.push('set'); this.n = value; }
  };`, `item.count ||= (log.push('rhs'), 9); item.count &&= 5;`);
  module.log.length = 0;
  root.querySelector('button')!.click();
  expect(root.querySelector('p')!.textContent).toBe('5:-');
  expect(module.log).toEqual(['get', 'get', 'set', 'get']);
});

it('reports completed member pattern targets before a later getter throws', async () => {
  const { root, module } = await compile('const item = { count: 1 };',
    `({ a: item.count, b: item.other } = { a: 7, get b() { throw Error('pattern'); } });`);
  expect(() => module.run()).toThrow('pattern');
  await Promise.resolve();
  expect(root.querySelector('p')!.textContent).toBe('7:-');
});

it('reports native member loop targets and delete results', async () => {
  const { root, module } = await compile('const item = { count: 1, other: 2 };',
    `for (item.count of [2, 3]) {} log.push(delete item.other);`);
  root.querySelector('button')!.click();
  expect(root.querySelector('p')!.textContent).toBe('3:-');
  expect(module.log).toEqual([true]);
});
