/** Native branch identity, lazy evaluation and placement checks. */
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

async function compile(source: string) {
  const code = compileModules({ './App.tsx': source }, { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
  const parsed = parse(code, { lang: 'js', sourceType: 'module' });
  expect(parsed.diagnostics).toEqual([]);
  expect(findAll(parsed.program, ['TryStatement', 'JSXElement', 'JSXFragment'])).toHaveLength(0);
  const directory = join(import.meta.dirname, '../../../tests/out/conditional-unit');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `case-${sequence++}.js`);
  writeFileSync(path, code);
  const module = await import(pathToFileURL(path).href);
  setScheduler((run) => run());
  const root = document.createElement('div');
  root.append(module.App('conditional', null));
  document.body.append(root);
  mounted.push(root);
  return { root, module, click: (selector: string) => root.querySelector<HTMLButtonElement>(selector)!.click() };
}

it('captures stored JSX at native evaluation time and updates its retained DOM', async () => {
  const { root, click } = await compile(`export function App() {
    let count = 1;
    const view = <section><p>{count}</p><input value="start" /></section>;
    count = 2;
    return <main>{view}<button id="inc" onClick={() => count++}>inc</button></main>;
  }`);
  expect(root.querySelector('p')!.textContent).toBe('1');
  const section = root.querySelector('section');
  root.querySelector('input')!.value = 'typed';
  click('#inc');
  expect(root.querySelector('p')!.textContent).toBe('3');
  expect(root.querySelector('section')).toBe(section);
  expect(root.querySelector('input')!.value).toBe('typed');
});

it('keeps stored JSX takeover until another native assignment replaces it', async () => {
  const { root, click } = await compile(`export function App() {
    let count = 1;
    let view = <b>{count}</b>;
    return <main>{view}<button id="inc" onClick={() => count++}>inc</button>
      <button id="hold" onClick={() => view = <i>held</i>}>hold</button></main>;
  }`);
  click('#inc');
  expect(root.querySelector('b')!.textContent).toBe('2');
  click('#hold');
  click('#inc');
  expect(root.querySelector('b')).toBeNull();
  expect(root.querySelector('i')!.textContent).toBe('held');
});

it('replays switch assignments of JSX and keeps a stable selected template', async () => {
  const { root, click } = await compile(`export function App() {
    let mode = 'a', count = 1;
    let view;
    switch (mode) { case 'a': view = <b>{count}</b>; break; default: view = <i>off</i>; }
    return <main>{view}<button id="inc" onClick={() => count++}>inc</button>
      <button id="toggle" onClick={() => mode = mode === 'a' ? 'b' : 'a'}>toggle</button></main>;
  }`);
  const b = root.querySelector('b');
  click('#inc');
  expect(root.querySelector('b')).toBe(b);
  expect(root.querySelector('b')!.textContent).toBe('2');
  click('#toggle');
  expect(root.querySelector('i')!.textContent).toBe('off');
  click('#toggle');
  expect(root.querySelector('b')!.textContent).toBe('2');
});

it('gives each consumer independent DOM when a helper returns the same JSX value', async () => {
  const { root, click } = await compile(`function make(value) { return <b>{value}</b>; }
    export function App() {
      let count = 1;
      const view = make(count);
      return <main>{view}{view}<button id="inc" onClick={() => count++}>inc</button></main>;
    }`);
  const [a, b] = root.querySelectorAll('b');
  expect(a).not.toBe(b);
  click('#inc');
  expect(root.querySelectorAll('b')[0]).toBe(a);
  expect(root.querySelectorAll('b')[1]).toBe(b);
  expect(a!.textContent).toBe('2');
  expect(b!.textContent).toBe('2');
});

it('recognizes a root component returning a module JSX alias through a helper', async () => {
  const { root } = await compile(`const view = <b>stored</b>;
    function getView() { return view; }
    export function App() { return getView(); }`);
  expect(root.querySelector('b')!.textContent).toBe('stored');
});

it('updates independent consumers of a module JSX memo', async () => {
  const { root, module, click } = await compile(`let count = 1;
    const view = <b>{count}</b>;
    export function App() {
      return <main>{view}<button id="inc" onClick={() => count++}>inc</button></main>;
    }`);
  root.append(module.App('conditional-second', null));
  const [a, b] = root.querySelectorAll('b');
  expect(a).not.toBe(b);
  click('#inc');
  expect(root.querySelectorAll('b')[0]).toBe(a);
  expect(root.querySelectorAll('b')[1]).toBe(b);
  expect(a!.textContent).toBe('2');
  expect(b!.textContent).toBe('2');
});

it('renders stored values in conditional leaves and inherits each consumer namespace', async () => {
  const { root, click } = await compile(`export function App() {
    let count = 1, show = true;
    const view = <circle r={count} />;
    return <main><svg>{show ? view : <path d="M0 0" />}</svg><aside>{view}</aside>
      <button id="inc" onClick={() => count++}>inc</button>
      <button id="toggle" onClick={() => show = !show}>toggle</button></main>;
  }`);
  const circle = root.querySelector('svg circle')!;
  expect(circle.namespaceURI).toBe('http://www.w3.org/2000/svg');
  expect(root.querySelector('aside circle')!.namespaceURI).toBe('http://www.w3.org/1999/xhtml');
  click('#inc');
  expect(root.querySelector('svg circle')).toBe(circle);
  expect(circle.getAttribute('r')).toBe('2');
  click('#toggle');
  expect(root.querySelector('svg path')!.namespaceURI).toBe('http://www.w3.org/2000/svg');
});

it('keeps nested stored JSX lazy and evaluates JSX logical operands in native order', async () => {
  const { root, module, click } = await compile(`export const log = [];
    function record(label) { log.push(label); return label; }
    export function App() {
      let show = false, count = 1;
      const view = <section>{show ? <b title={record('b')}>{count}</b> : <i title={record('i')}>off</i>}</section>;
      return <main>{view}{<span title={record('left')} /> && <p>{count}</p>}
        <button id="toggle" onClick={() => show = !show}>toggle</button></main>;
    }`);
  expect(module.log).toEqual(['i', 'left']);
  expect(root.querySelector('span')).toBeNull();
  const section = root.querySelector('section');
  click('#toggle');
  expect(root.querySelector('section')).toBe(section);
  expect(root.querySelector('b')!.textContent).toBe('1');
  expect(module.log).toEqual(['i', 'left', 'b']);
});

it('updates a bare returned conditional and preserves its root range on a swap', async () => {
  const { root, module, click } = await compile(`export let show = true, count = 1;
    export function toggle() { show = !show; }
    export function App() { return show ? <button id="inc" onClick={() => count++}>{count}</button> : <i>off</i>; }`);
  const button = root.querySelector('button');
  click('#inc');
  expect(root.querySelector('button')).toBe(button);
  expect(root.textContent).toBe('2');
  module.toggle();
  await Promise.resolve();
  expect(root.textContent).toBe('off');
  module.toggle();
  await Promise.resolve();
  expect(root.textContent).toBe('2');
  expect(root.querySelector('button')).not.toBe(button);
});

it('accepts expression-bodied arrows returning logical markup or zero', async () => {
  const { root, module, click } = await compile(`export let count = 0;
    export function start() { count = 1; }
    export const App = () => count && <button id="clear" onClick={() => count = 0}>{count}</button>;`);
  expect(root.textContent).toBe('0');
  module.start();
  await Promise.resolve();
  expect(root.querySelector('button')!.textContent).toBe('1');
  click('#clear');
  expect(root.textContent).toBe('0');
});

it('folds early returns while retaining component state across branch swaps', async () => {
  const { root, click } = await compile(`export function App() {
    let show = false, count = 1;
    if (!show) return <button id="open" onClick={() => show = true}>open</button>;
    return <main><p>{count}</p><button id="inc" onClick={() => count++}>inc</button>
      <button id="close" onClick={() => show = false}>close</button></main>;
  }`);
  expect(root.textContent).toBe('open');
  click('#open');
  click('#inc');
  expect(root.querySelector('p')!.textContent).toBe('2');
  click('#close');
  expect(root.textContent).toBe('open');
  click('#open');
  expect(root.querySelector('p')!.textContent).toBe('2');
});

it('retains the same fallthrough markup reached by different nested return paths', async () => {
  const { root, click } = await compile(`export function App() {
    let a = false, b = false;
    if (a) { if (b) return <button id="back" onClick={() => b = false}>selected</button>; }
    return <main><p>fallback</p><button id="a" onClick={() => a = !a}>a</button>
      <button id="b" onClick={() => b = !b}>b</button></main>;
  }`);
  const p = root.querySelector('p');
  click('#a');
  expect(root.querySelector('p')).toBe(p);
  click('#b');
  expect(root.textContent).toBe('selected');
  click('#back');
  expect(root.querySelector('p')!.textContent).toBe('fallback');
});

it('retains a selected branch, updates its sites and replaces it only on a switch', async () => {
  const { root, click } = await compile(`export function App() {
    let show = true, count = 1;
    return <main><span>before</span>{show ? <section><p>{count}</p><input value="start" /></section> : <b>off</b>}
      <span>after</span><button id="inc" onClick={() => count++}>inc</button>
      <button id="toggle" onClick={() => show = !show}>toggle</button></main>;
  }`);
  const section = root.querySelector('section');
  root.querySelector('input')!.value = 'typed';
  click('#inc');
  expect(root.querySelector('section')).toBe(section);
  expect(root.querySelector('p')!.textContent).toBe('2');
  expect(root.querySelector('input')!.value).toBe('typed');
  expect(root.querySelector('main')!.textContent).toBe('before2afterinctoggle');
  click('#toggle');
  expect(root.querySelector('section')).toBeNull();
  expect(root.querySelector('b')!.textContent).toBe('off');
  click('#toggle');
  expect(root.querySelector('section')).not.toBe(section);
  expect(root.querySelector('input')!.value).toBe('start');
  expect(root.querySelector('p')!.textContent).toBe('2');
});

it('keeps inactive attributes lazy and evaluates a selector only when its inputs change', async () => {
  const { root, module, click } = await compile(`export const log = [];
    function choose(show) { log.push('choose'); return show; }
    function attribute(count) { log.push('attribute:' + count); return count; }
    export function App() {
      let show = false, count = 1;
      return <main>{choose(show) ? <b title={attribute(count)}>{count}</b> : <i>off</i>}
        <button id="inc" onClick={() => count++}>inc</button>
        <button id="toggle" onClick={() => show = !show}>toggle</button></main>;
    }`);
  expect(module.log).toEqual(['choose']);
  click('#inc');
  expect(module.log).toEqual(['choose']);
  click('#toggle');
  expect(module.log).toEqual(['choose', 'choose', 'attribute:2']);
  const branch = root.querySelector('b');
  click('#inc');
  expect(root.querySelector('b')).toBe(branch);
  expect(root.querySelector('b')!.title).toBe('3');
  expect(module.log).toEqual(['choose', 'choose', 'attribute:2', 'attribute:3']);
});

it('preserves logical falsy values and evaluates each left operand once', async () => {
  const { root, module, click } = await compile(`export const log = [];
    function left(value) { log.push(value); return value; }
    export function App() {
      let value = 0;
      return <main><p>{left(value) && <b>{value}</b>}</p>
        <button id="inc" onClick={() => value++}>inc</button></main>;
    }`);
  expect(root.querySelector('p')!.textContent).toBe('0');
  expect(module.log).toEqual([0]);
  click('#inc');
  const branch = root.querySelector('b');
  expect(root.querySelector('p')!.textContent).toBe('1');
  expect(module.log).toEqual([0, 1]);
  click('#inc');
  expect(root.querySelector('b')).toBe(branch);
  expect(root.querySelector('p')!.textContent).toBe('2');
  expect(module.log).toEqual([0, 1, 2]);
});

it('updates nested regions and conditional fragment roots in authored order', async () => {
  const { root, click } = await compile(`export function App() {
    let a = true, b = true;
    return <>{a ? <><p>{b ? <b>yes</b> : <i>no</i>}</p><span>end</span></> : 'off'}
      <button id="a" onClick={() => a = !a}>a</button>
      <button id="b" onClick={() => b = !b}>b</button></>;
  }`);
  expect(root.textContent).toBe('yesendab');
  const p = root.querySelector('p');
  click('#b');
  expect(root.querySelector('p')).toBe(p);
  expect(root.textContent).toBe('noendab');
  click('#a');
  expect(root.textContent).toBe('offab');
  click('#a');
  expect(root.textContent).toBe('noendab');
});

it('keeps conditional SVG branches in their inherited namespace', async () => {
  const { root, click } = await compile(`export function App() {
    let show = true;
    return <main><svg>{show ? <circle r="2" /> : <path d="M0 0" />}</svg>
      <button id="toggle" onClick={() => show = !show}>toggle</button></main>;
  }`);
  expect(root.querySelector('circle')!.namespaceURI).toBe('http://www.w3.org/2000/svg');
  click('#toggle');
  expect(root.querySelector('path')!.namespaceURI).toBe('http://www.w3.org/2000/svg');
});

it('renders nullish and or fallbacks without evaluating inactive markup', async () => {
  const { root, click } = await compile(`export function App() {
    let value = null;
    return <main><p>{value ?? <b>none</b>}:{value || <i>empty</i>}</p>
      <button id="set" onClick={() => value = 0}>set</button></main>;
  }`);
  expect(root.querySelector('p')!.textContent).toBe('none:empty');
  click('#set');
  expect(root.querySelector('p')!.textContent).toBe('0:empty');
  expect(root.querySelector('b')).toBeNull();
});

it('lowers proven-boolean && conditionals to index-only mode while preserving non-boolean falsy values', async () => {
  const boolSrc = `export function App() {
    let count = 0;
    let hidden = false;
    return <main>
      <section>{count > 0 && !hidden && <b>shown</b>}</section>
      <button id="inc" onClick={() => count++}>inc</button>
      <button id="hide" onClick={() => hidden = !hidden}>hide</button>
    </main>;
  }`;
  const boolCode = compileModules({ './App.tsx': boolSrc }, { resolveImport: () => false })['./App.tsx']!;
  expect(boolCode).not.toContain('valueBranch');

  const { root, click } = await compile(boolSrc);
  expect(root.querySelector('section')!.textContent).toBe('');
  click('#inc');
  expect(root.querySelector('section')!.textContent).toBe('shown');
  click('#hide');
  expect(root.querySelector('section')!.textContent).toBe('');

  // Non-boolean left operand (`count && ...`) must still render `0` verbatim when falsy.
  const numSrc = `export function App() {
    let count = 0;
    return <main><section>{count && <b>yes</b>}</section><button id="inc" onClick={() => count++}>inc</button></main>;
  }`;
  const { root: numRoot, click: numClick } = await compile(numSrc);
  expect(numRoot.querySelector('section')!.textContent).toBe('0');
  numClick('#inc');
  expect(numRoot.querySelector('section')!.textContent).toBe('yes');
});
