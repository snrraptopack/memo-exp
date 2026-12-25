/** Native execution checks: call counts, ordering and const errors are observable. */
import { afterEach, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yuku';
import { findAll } from '../../core/syntax';
import { setScheduler } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../../tests/harness/compilers';
import { compileModules } from '../../pipeline';

let sequence = 0;
const mounted: HTMLElement[] = [];
afterEach(() => {
  for (const root of mounted.splice(0)) root.remove();
  clearCompiledApps();
});

async function compile(source: string, optimize = true) {
  const code = compileModules({ './App.tsx': source }, { runtimePath: '@auwla/runtime/testing', optimize })['./App.tsx']!;
  const parsed = parse(code, { lang: 'js', sourceType: 'module' });
  expect(parsed.diagnostics).toEqual([]);
  expect(findAll(parsed.program, 'TryStatement')).toHaveLength(0);
  const directory = join(import.meta.dirname, '../../../tests/out/memo-unit');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `case-${sequence++}.js`);
  writeFileSync(path, code);
  const module = await import(pathToFileURL(path).href);
  setScheduler((run) => run());
  const root = document.createElement('div');
  root.append(module.App('memo', null));
  document.body.append(root);
  mounted.push(root);
  const click = (selector = 'button') => root.querySelector<HTMLButtonElement>(selector)!.click();
  return { module, root, click };
}

it.each([true, false])('keeps a snapshot when its body builder replays (optimize=%s)', async (optimize) => {
  const { module, root, click } = await compile(`
    export const seen = [];
    export function App() {
      let count = 0;
      let previous = $snapshot(count);
      let text = '';
      let comparison = '';
      if (count !== previous) {
        comparison = previous + ':' + count;
        text = '';
        previous = count;
      }
      $effect(() => { seen.push(previous); });
      return <main>
        <input value={text} onInput={event => { text = event.currentTarget.value; }} />
        <output>{comparison}</output>
        <button onClick={() => count++}>Add</button>
      </main>;
    }
  `, optimize);

  const input = root.querySelector('input')!;
  expect(module.seen).toEqual([0]);
  input.value = 'draft';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  expect(module.seen).toEqual([0]);

  click();
  expect(root.querySelector('output')!.textContent).toBe('0:1');
  expect(input.value).toBe('draft');
  click();
  expect(root.querySelector('output')!.textContent).toBe('1:2');
  expect(module.seen).toEqual([0, 1, 2]);
});

it('keeps native nested-block storage reactive through escaped closures', async () => {
  const { root, click } = await compile(`export function App() {
    let read, increment, take;
    {
      let count = 1;
      let twice = count * 2;
      read = () => twice;
      increment = () => count++;
      take = () => twice = 50;
    }
    return <main><p>{read()}</p><button id="inc" onClick={increment}>inc</button>
      <button id="take" onClick={take}>take</button></main>;
  }`);
  expect(root.querySelector('p')!.textContent).toBe('2');
  click('#inc');
  expect(root.querySelector('p')!.textContent).toBe('4');
  click('#take');
  expect(root.querySelector('p')!.textContent).toBe('50');
  click('#inc');
  expect(root.querySelector('p')!.textContent).toBe('50');
});

it('refreshes a block memo from outer state without recreating its local state', async () => {
  const { root, click } = await compile(`export function App() {
    let factor = 2, read, increment;
    {
      let count = 1;
      const product = count * factor;
      read = () => product;
      increment = () => count++;
    }
    return <main><p>{read()}</p><button id="inc" onClick={increment}>inc</button>
      <button id="factor" onClick={() => factor++}>factor</button></main>;
  }`);
  click('#inc');
  expect(root.querySelector('p')!.textContent).toBe('4');
  click('#factor');
  expect(root.querySelector('p')!.textContent).toBe('6');
  click('#inc');
  expect(root.querySelector('p')!.textContent).toBe('9');
});

it('retains separate lexical activations and completes scopes on loop exits', async () => {
  const { root, click } = await compile(`export function App() {
    const reads = [], increments = [];
    for (let i = 0; i < 3; i++) {
      let count = i + 1;
      const twice = count * 2;
      reads.push(() => twice);
      increments.push(() => count++);
      if (i === 0) continue;
      if (i === 1) break;
    }
    return <main><p>{reads.map(read => read()).join(':')}</p>
      <button id="a" onClick={() => increments[0]()}>a</button>
      <button id="b" onClick={() => increments[1]()}>b</button></main>;
  }`);
  expect(root.querySelector('p')!.textContent).toBe('2:4');
  click('#a');
  expect(root.querySelector('p')!.textContent).toBe('4:4');
  click('#b');
  expect(root.querySelector('p')!.textContent).toBe('4:6');
});

it('refreshes block factory closures returned before the block ends', async () => {
  const { root, click } = await compile(`function make(seed) {
    if (seed) {
      let count = seed;
      const twice = count * 2;
      return { read: () => twice, inc: () => count++ };
    }
  }
  export function App() {
    const a = make(1), b = make(3);
    return <main><p>{a.read()}:{b.read()}</p>
      <button id="a" onClick={() => a.inc()}>a</button>
      <button id="b" onClick={() => b.inc()}>b</button></main>;
  }`);
  expect(root.querySelector('p')!.textContent).toBe('2:6');
  click('#a');
  expect(root.querySelector('p')!.textContent).toBe('4:6');
  click('#b');
  expect(root.querySelector('p')!.textContent).toBe('4:8');
});

it('replays block builders and keeps shadows and shallow aliases native', async () => {
  const { root, click } = await compile(`export function App() {
    let seed = 1, read, edit;
    {
      const source = { n: 2 };
      const copy = { ...source };
      let total = seed;
      if (seed) total += copy.n;
      read = () => total;
      edit = () => source.n++;
    }
    return <main><p>{read()}</p><button id="edit" onClick={edit}>edit</button>
      <button id="seed" onClick={() => seed++}>seed</button></main>;
  }`);
  expect(root.querySelector('p')!.textContent).toBe('3');
  click('#edit');
  expect(root.querySelector('p')!.textContent).toBe('4');
  click('#seed');
  expect(root.querySelector('p')!.textContent).toBe('5');
});

it('keeps shadowed block bindings distinct and propagates across nested blocks', async () => {
  const { root, click } = await compile(`export function App() {
    let read, increment;
    let count = 100;
    {
      let count = 1;
      const twice = count * 2;
      {
        const label = twice + 1;
        read = () => label;
      }
      increment = () => count++;
    }
    return <main><p>{count}:{read()}</p><button onClick={increment}>inc</button></main>;
  }`);
  expect(root.querySelector('p')!.textContent).toBe('100:3');
  click();
  expect(root.querySelector('p')!.textContent).toBe('100:5');
});

it('tracks module block closures without exposing block-local exports', async () => {
  const { root, click } = await compile(`let read, increment;
    {
      let count = 1;
      const twice = count * 2;
      read = () => twice;
      increment = () => count++;
    }
    export function App() {
      return <main><p>{read()}</p><button onClick={increment}>inc</button></main>;
    }`);
  expect(root.querySelector('p')!.textContent).toBe('2');
  click();
  expect(root.querySelector('p')!.textContent).toBe('4');
});

it('recomputes a chain in order and skips unrelated updates and setup calls', async () => {
  const { module, root, click } = await compile(`
    export const log = [];
    function read(label, value) { log.push(label); return value; }
    export function App() {
      let count = 1, other = 0;
      const once = read('once', 3);
      const doubled = read('double', count * 2);
      const label = read('label', doubled + 1);
      return <main><p>{label}:{once}:{other}</p>
        <button id="more" onClick={() => count++}>more</button>
        <button id="other" onClick={() => other++}>other</button></main>;
    }`);
  click('#other');
  expect(module.log).toEqual(['once', 'double', 'label']);
  click('#more');
  expect(root.querySelector('p')!.textContent).toBe('5:3:1');
  expect(module.log).toEqual(['once', 'double', 'label', 'double', 'label']);
});

it('resets loop accumulators and preserves break, continue and switch control flow', async () => {
  const { root, click } = await compile(`export function App() {
    let limit = 3;
    let sum = 0;
    for (let i = 0; i < limit; i++) {
      if (i === 1) continue;
      if (i === 5) break;
      sum += i;
    }
    let label;
    switch (sum) { case 2: label = 'small'; break; default: label = String(sum); }
    return <main><p>{sum}:{label}</p><button onClick={() => limit += 3}>more</button></main>;
  }`);
  expect(root.querySelector('p')!.textContent).toBe('2:small');
  click();
  expect(root.querySelector('p')!.textContent).toBe('9:9');
  click();
  expect(root.querySelector('p')!.textContent).toBe('9:9');
});

it('runs shared body builders once and retains interleaved computation order', async () => {
  const { module, root, click } = await compile(`
    export const log = [];
    function record(name, value) { log.push(name + ':' + value); return value; }
    export function App() {
      let count = 1;
      let a = record('a', count), b = record('b', count * 2);
      if (count) { a += count; b += a; log.push('build'); }
      const middle = record('middle', a + b);
      a += middle;
      return <main><p>{a}:{b}:{middle}</p><button onClick={() => count++}>more</button></main>;
    }`);
  expect(root.querySelector('p')!.textContent).toBe('8:4:6');
  click();
  expect(root.querySelector('p')!.textContent).toBe('16:8:12');
  expect(module.log).toEqual(['a:1', 'b:2', 'build', 'middle:6', 'a:2', 'b:4', 'build', 'middle:12']);
});

it('resets an accumulator before a later-declared input is recomputed', async () => {
  const { root, click } = await compile(`export function App() {
    let count = 1;
    let sum = 0;
    const limit = count * 2;
    for (let i = 0; i < limit; i++) sum += i;
    return <main><p>{sum}</p><button onClick={() => count++}>more</button></main>;
  }`);
  expect(root.querySelector('p')!.textContent).toBe('1');
  click();
  expect(root.querySelector('p')!.textContent).toBe('6');
});

it('evaluates native pattern keys, defaults and rest once in order', async () => {
  const { module, root, click } = await compile(`
    export const log = [];
    function record(name, value) { log.push(name); return value; }
    export function App() {
      let count = 1;
      const { [record('key', 'missing')]: first = record('default', count), ...rest } = record('rhs', { extra: count + 1 });
      const [second = first, ...tail] = [undefined, rest.extra];
      return <main><p>{first}:{second}:{tail.join(',')}</p><button onClick={() => count++}>more</button></main>;
    }`);
  click();
  expect(root.querySelector('p')!.textContent).toBe('2:2:3');
  expect(module.log).toEqual(['rhs', 'key', 'default', 'rhs', 'key', 'default']);
});

it('keeps const assignment failures and coerces the current value for updates', async () => {
  const { module, root, click } = await compile(`
    export const log = [];
    export let assign, increment, pattern;
    export function App() {
      let count = 1;
      const value = { seed: count, valueOf() { log.push(this.seed); return this.seed; } };
      const number = count * 2;
      assign = () => { number = (log.push('rhs'), 10); };
      increment = () => value++;
      pattern = () => { ({ number } = { number: 20 }); };
      return <main><p>{number}</p><button onClick={() => count++}>more</button></main>;
    }`);
  click();
  expect(root.querySelector('p')!.textContent).toBe('4');
  expect(() => module.assign()).toThrow(TypeError);
  expect(() => module.increment()).toThrow(TypeError);
  expect(() => module.pattern()).toThrow(TypeError);
  expect(module.log).toEqual(['rhs', 2]);
  expect(root.querySelector('p')!.textContent).toBe('4');
});

it('retains lexical shadows and inferred function names on replay', async () => {
  const { root, click } = await compile(`export function App() {
    let count = 1;
    const value = count;
    const fn = count && function () {};
    function local() { const value = 40; return value; }
    return <main><p>{value}:{local()}:{fn.name}</p><button onClick={() => count++}>more</button></main>;
  }`);
  click();
  expect(root.querySelector('p')!.textContent).toBe('2:40:');
});

it('replays a visible helper builder without repeating it on the queued batch', async () => {
  const { module, root, click } = await compile(`
    export const log = [];
    export function App() {
      let count = 1;
      let total = 0;
      function build() { total += count; log.push(total); }
      build();
      return <main><p>{total}</p><button onClick={() => count++}>more</button></main>;
    }`);
  click();
  await Promise.resolve();
  expect(root.querySelector('p')!.textContent).toBe('2');
  expect(module.log).toEqual([1, 2]);
});

it('shares a declaration that also builds an earlier value', async () => {
  const { module, root, click } = await compile(`
    export const log = [];
    export function App() {
      let count = 1;
      let total = 0;
      const result = (log.push(count), total += count);
      return <main><p>{total}:{result}</p><button onClick={() => count++}>more</button></main>;
    }`);
  click();
  expect(root.querySelector('p')!.textContent).toBe('2:2');
  expect(module.log).toEqual([1, 2]);
});

it('keeps write commits in functions created by a replayed initializer', async () => {
  const { root, click } = await compile(`export function App() {
    let mode = 0, count = 0;
    const increment = mode ? () => count += 2 : () => count++;
    return <main><p>{count}</p><button id="mode" onClick={() => mode++}>mode</button>
      <button id="count" onClick={increment}>count</button></main>;
  }`);
  click('#count');
  expect(root.querySelector('p')!.textContent).toBe('1');
  click('#mode');
  click('#count');
  expect(root.querySelector('p')!.textContent).toBe('3');
});

// Each once compiled to a file that did not parse. Compared with the reference in
// `tests/cases/state-and-derived.test.ts`.
const modes = [
  { mode: 'optimized', optimize: true },
  { mode: 'general', optimize: false },
];

it.each(modes)('runs a declaration that awaits once, when its function reaches it ($mode)', async ({ optimize }) => {
  const { root, click } = await compile(`
    async function make(load) {
      let a = 1;
      const got = await load(a);
      return { inc() { a++; }, a() { return a; }, got() { return got; } };
    }
    let made = null;
    make(async (value) => value * 10).then((value) => { made = value; });
    export function App() {
      let n = 0;
      return <main><p>{made === null ? 'none' : made.a() + ':' + made.got()}:{n}</p>
        <button id="inc" onClick={() => { made.inc(); n++; }}>inc</button></main>;
    }
  `, optimize);
  await new Promise((resolve) => setTimeout(resolve, 0));
  click('#inc');
  expect(root.querySelector('p')!.textContent).toBe('2:10:1');
  click('#inc');
  expect(root.querySelector('p')!.textContent).toBe('3:10:2');
});

it.each(modes)('runs a declaration that yields once, when its generator reaches it ($mode)', async ({ optimize }) => {
  const { root } = await compile(`
    function* counter() {
      let a = 1;
      const given = yield a;
      const read = () => a + given;
      a++;
      yield read();
    }
    export function App() {
      const steps = counter();
      steps.next();
      const second = steps.next(5).value;
      return <main><p>{second}</p></main>;
    }
  `, optimize);
  expect(root.querySelector('p')!.textContent).toBe('7');
});

it.each(modes)('compiles sequential derived chains cleanly without redundant runtime scaffolding ($mode)', async ({ optimize }) => {
  const source = `export function App() {
    let count = 2;
    const doubled = count * 2;
    const squared = count ** 2;
    const total = doubled + squared;
    return (
      <section>
        <output id="count">{count}</output>
        <output id="doubled">{doubled}</output>
        <output id="squared">{squared}</output>
        <output id="total">{total}</output>
        <button onClick={() => count++}>Increment +</button>
      </section>
    );
  }`;
  if (optimize) {
    const code = compileModules({ './App.tsx': source }, { runtimePath: '@auwla/runtime/testing', optimize: true })['./App.tsx']!;
    expect(code).not.toContain('false ||');
    expect(code).not.toContain('&& (false || true)');
    expect(code).not.toContain('while');
    expect(code).not.toContain('_propagate');
    expect(code).not.toContain('_textActive');
    expect(code).not.toContain('cleanupSites');
    expect(code).not.toContain('createBuildScope');
    expect(code).not.toContain('unchangedWrite');
    expect(code).not.toContain('textValue');
    expect(code).not.toContain('const _next');
    expect(code).not.toMatch(/\(doubled\s*=/);
    expect(code).toContain('let _dirty = 0;');
    expect(code).not.toContain('_countVersion');
    expect(code).not.toContain('_from');

    const mixed = compileModules({
      './App.tsx': `export function App() {
        let count = 0;
        const even = count % 2 === 0;
        const empty = count > 2 ? null : undefined;
        return <main><span>{even}</span><span>{empty}</span><button onClick={() => count++}>+</button></main>;
      }`,
    }, { runtimePath: '@auwla/runtime/testing', optimize: true })['./App.tsx']!;
    expect(mixed).toContain('_MD.textValue');
  }
  const { root, click } = await compile(source, optimize);
  const values = () => [...root.querySelectorAll('output')].map((node) => node.textContent);
  expect(values()).toEqual(['2', '4', '4', '8']);
  click();
  expect(values()).toEqual(['3', '6', '9', '15']);
  click();
  expect(values()).toEqual(['4', '8', '16', '24']);
});

it.each(modes)('skips downstream derived work when a primitive memo keeps its value ($mode)', async ({ optimize }) => {
  const { module, root, click } = await compile(`
    export let readLabel;
    export function App() {
      let count = 0;
      const parity = count % 2;
      const label = [parity];
      readLabel = () => label;
      return <main><p>{label[0]}</p><button onClick={() => count += 2}>even</button><button id="step" onClick={() => count++}>step</button></main>;
    }
  `, optimize);
  const initial = module.readLabel();
  expect(root.querySelector('p')!.textContent).toBe('0');
  click();
  expect(root.querySelector('p')!.textContent).toBe('0');
  expect(module.readLabel()).toBe(initial);
  click('#step');
  expect(root.querySelector('p')!.textContent).toBe('1');
  expect(module.readLabel()).not.toBe(initial);
});

it.each(modes)('keeps interleaved loop accumulators accurate alongside upstream chains ($mode)', async ({ optimize }) => {
  const { root, click } = await compile(`export function App() {
    let count = 1;
    const a = count * 2;
    let c = 0;
    const b = a + 1;
    for (let i = 0; i < b; i++) c += i;
    return <main><p>{b}:{c}</p><button onClick={() => count++}>more</button></main>;
  }`, optimize);
  expect(root.querySelector('p')!.textContent).toBe('3:3');
  click();
  expect(root.querySelector('p')!.textContent).toBe('5:10');
});

it.each(modes)('stops propagating to downstream memos after takeover on an upstream memo ($mode)', async ({ optimize }) => {
  const { root, click } = await compile(`export function App() {
    let count = 1;
    let doubled = count * 2;
    const total = doubled + 1;
    return <main><p>{doubled}:{total}</p>
      <button id="inc" onClick={() => count++}>inc</button>
      <button id="take" onClick={() => doubled = 10}>take</button></main>;
  }`, optimize);
  expect(root.querySelector('p')!.textContent).toBe('2:3');
  click('#inc');
  expect(root.querySelector('p')!.textContent).toBe('4:5');
  click('#take');
  expect(root.querySelector('p')!.textContent).toBe('10:11');
  click('#inc');
  expect(root.querySelector('p')!.textContent).toBe('10:11');
});
