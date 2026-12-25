/** Both compiler modes must preserve native values and the reference behavior. */
import { afterEach, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { _internals, getExtensionStore, mount, setScheduler, type MountedApplication } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../tests/harness/compilers';
import { behaves } from '../../tests/harness/run';
import { compileModules } from '../pipeline';

const hosts: HTMLElement[] = [];
const applications: MountedApplication[] = [];
let sequence = 0;

async function nativeModule(source: string, optimize: boolean) {
  const code = compileModules({ './App.tsx': source }, {
    optimize,
    runtimePath: '@auwla/runtime/testing',
  })['./App.tsx']!;
  const directory = join(import.meta.dirname, '../../tests/out/primitive-lifetime');
  const file = join(directory, `case-${sequence++}.js`);

  mkdirSync(directory, { recursive: true });
  writeFileSync(file, code);
  return import(pathToFileURL(file).href);
}

afterEach(() => {
  for (const app of applications.splice(0)) app.unmount();
  clearCompiledApps();
  for (const host of hosts.splice(0)) host.remove();
  delete (globalThis as { __awPrimitiveStop?: () => void }).__awPrimitiveStop;
});

behaves('primitive sites retain derived replay, callback writes and later takeover', {
  source: `
    export function App() {
      let count = 1;
      let total = count * 2;
      const view = <b>{total || 'empty'}</b>;
      function increment() { count++; }
      return <main>{view}<p>{count}</p>
        <button id="inc" onClick={() => increment()}>inc</button>
        <button id="take" onClick={() => total = 0}>take</button></main>;
    }
  `,
  steps: [{ click: '#inc' }, { click: '#take' }, { click: '#inc' }],
  check(container, observation) {
    expect(container.querySelector('b')?.textContent).toBe(['2', '4', 'empty', 'empty'][observation]);
    expect(container.querySelector('p')?.textContent).toBe(['1', '2', '2', '3'][observation]);
  },
});

behaves('a later callback can replace initial primitive state with markup and arrays', {
  source: `
    export function App() {
      let value = 0;
      const change = () => { value = [<b>one</b>, <i>two</i>]; };
      return <main><section>{value}</section>
        <button id="change" onClick={() => change()}>change</button>
        <button id="reset" onClick={() => value = 2}>reset</button></main>;
    }
  `,
  steps: [{ click: '#change' }, { click: '#reset' }, { click: '#change' }],
  check(container, observation) {
    expect(container.querySelector('section')?.textContent).toBe(['0', 'onetwo', '2', 'onetwo'][observation]);
    expect(container.querySelectorAll('section b')).toHaveLength(observation % 2);
  },
});

behaves('iterable declarations keep implicit child values general inside stored markup', {
  source: `
    export function App() {
      const views = [];
      for (let value of [[1, 2], <b>three</b>]) views.push(<section>{value}</section>);
      return <main>{views}</main>;
    }
  `,
  steps: [],
  check(container) {
    expect([...container.querySelectorAll('section')].map((node) => node.textContent)).toEqual(['12', 'three']);
    expect(container.querySelector('section b')?.textContent).toBe('three');
  },
});

behaves('primitive source results retain their pending presentation', {
  source: `
    import { $read, Group } from '@auwla/data';
    export function App() {
      const user = $read(defer('user'));
      const total = user.value * 2;
      return <Group pending={() => <i>loading</i>}><p>{total}</p></Group>;
    }
  `,
  steps: [{ resolve: 'user', value: { value: 3 } }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(['loading', '6'][observation]);
  },
});

it.each([true, false])('ignores later text writes when coercion disposes a stored view (optimize: %p)', async (optimize) => {
  const source = `
    export function App() {
      let count = 0;
      const view = <section title={{ toString() {
        if (count > 0) globalThis.__awPrimitiveStop();
        return '';
      } }}><span>{count}</span></section>;
      return <main>{view}<button onClick={() => count++}>inc</button></main>;
    }
  `;
  const module = await nativeModule(source, optimize);
  const host = document.createElement('div');

  document.body.append(host);
  hosts.push(host);
  setScheduler((run) => run());
  const app = mount(host, module.App);
  applications.push(app);
  const text = host.querySelector('span')!.firstChild as Text;
  (globalThis as { __awPrimitiveStop?: () => void }).__awPrimitiveStop = () => app.unmount();

  host.querySelector<HTMLButtonElement>('button')!.click();

  expect(host.childNodes).toHaveLength(0);
  expect(text.data).toBe('0');
});

it.each([true, false])('releases static scalar component disposal ownership (optimize: %p)', async (optimize) => {
  const module = await nativeModule(`
    export function App() { const value = 'text'; return <span>{value}</span>; }
  `, optimize);
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const app = mount(host, module.App);
  applications.push(app);
  const cleanups = getExtensionStore<{ cleanups: Map<string, unknown> }>('cleanup', () => ({ cleanups: new Map() })).cleanups;

  // Optimized, a static scalar has nothing to release at all; nothing may leak either way.
  expect(cleanups.has('./App.tsx#App')).toBe(!optimize);
  app.unmount();
  expect(cleanups.has('./App.tsx#App')).toBe(false);
});

it.each([true, false])('shares one disposal guard across adjacent text sites without guarding mount (optimize: %p)', async (optimize) => {
  const source = `
    export function App() {
      let count = 0;
      const view = <section title={{ toString() {
        if (count > 0) globalThis.__awPrimitiveStop();
        return '';
      } }}><span id="a">{count}</span><span id="b">{count + 1}</span></section>;
      return <main>{view}<button onClick={() => count++}>inc</button></main>;
    }
  `;
  if (optimize) {
    const code = compileModules({ './App.tsx': source }, { optimize: true, runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
    expect(code.match(/let _textActive\d* = true;/g)).toHaveLength(1);
    expect(code).not.toMatch(/let _textActive\d* = true;\s*if \(_textActive/);
  }
  const module = await nativeModule(source, optimize);
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  setScheduler((run) => run());
  const app = mount(host, module.App);
  applications.push(app);
  const first = host.querySelector('#a')!.firstChild as Text;
  const second = host.querySelector('#b')!.firstChild as Text;
  (globalThis as { __awPrimitiveStop?: () => void }).__awPrimitiveStop = () => app.unmount();

  host.querySelector<HTMLButtonElement>('button')!.click();

  expect(host.childNodes).toHaveLength(0);
  expect(first.data).toBe('0');
  expect(second.data).toBe('1');
});

it.each([true, false])('leaves no registered entity when a quiet-scope component throws during setup (optimize: %p)', async (optimize) => {
  const module = await nativeModule(`
    export function App() {
      let a = 1n;
      const b = a + 2;
      return <p onClick={() => a++}>{b}</p>;
    }
  `, optimize);
  const before = _internals().registry.size;
  expect(() => module.App('quiet-throw', null)).toThrow(TypeError);
  if (optimize) {
    expect(_internals().registry.has('quiet-throw')).toBe(false);
  }
  await Promise.resolve();
  expect(_internals().registry.has('quiet-throw')).toBe(false);
  expect(_internals().registry.size).toBe(before);
});

behaves('directText updates numbers, negative zero, NaN and strings alongside nullable primitive sites', {
  source: `
    export function App() {
      let step = 0;
      const values = [0, -0, NaN, '', 'hi', '123'];
      let current = 0;
      const flag = step % 2 === 0;
      const maybe = step === 0 ? null : step === 1 ? undefined : 'ok';
      const formatted = 'v:' + current;
      function advance() {
        step++;
        current = values[step] ?? 99;
      }
      return (
        <main>
          <span id="cur">{current}</span>
          <span id="fmt">{formatted}</span>
          <span id="flag">{flag}</span>
          <span id="maybe">{maybe}</span>
          <button onClick={() => advance()}>next</button>
        </main>
      );
    }
  `,
  steps: [{ click: 'button' }, { click: 'button' }, { click: 'button' }, { click: 'button' }, { click: 'button' }],
  check(container, observation) {
    const cur = ['0', '0', 'NaN', '', 'hi', '123'][observation];
    const fmt = ['v:0', 'v:0', 'v:NaN', 'v:', 'v:hi', 'v:123'][observation];
    const maybe = ['', '', 'ok', 'ok', 'ok', 'ok'][observation];
    expect(container.querySelector('#cur')?.textContent).toBe(cur);
    expect(container.querySelector('#fmt')?.textContent).toBe(fmt);
    expect(container.querySelector('#flag')?.textContent).toBe('');
    expect(container.querySelector('#maybe')?.textContent).toBe(maybe);
  },
});
