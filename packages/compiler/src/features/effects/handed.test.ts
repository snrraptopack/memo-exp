/** What an effect hands on to something that lasts (`handed.ts`): which inputs are told to the runtime, and what it makes of them. */
import { afterEach, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setScheduler } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../../tests/harness/compilers';
import { compileModules } from '../../pipeline';

const LIBRARY = `const lib = new Function(\`class Thing { constructor(of = null) { this.of = of; this.turn = 0; } } return { Thing };\`)();`;

/** The last argument of the effect's registration, where there is one. */
function toldOf(source: string): string | null {
  const output = compileModules({ './App.tsx': source })['./App.tsx']!;
  return /\], _\w*id, (\[.*\])\);/.exec(output)?.[1] ?? null;
}

const app = (body: string, params = ''): string => `${LIBRARY}
export function App(${params}) { let n = 0; ${body} return <button onClick={() => { n++; }}>{n}</button>; }`;

it('an object given to something that lasts is told', () => {
  expect(toldOf(app('const box = new lib.Thing(n); $effect(() => { const view = new lib.Thing(box); return () => { view.turn++; }; });'))).toContain('() => ');
  expect(toldOf(app('$effect(() => { const view = new lib.Thing({ of: props.box }); return () => { view.turn++; }; });', 'props'))).toContain('() => ');
});

it('one that the effect reads too, or an effect that gives no cleanup, is not', () => {
  expect(toldOf(app('const box = new lib.Thing(n); $effect(() => { const view = new lib.Thing(box); view.turn = box.turn; return () => { view.turn++; }; });'))).toBeNull();
  expect(toldOf(app('const box = new lib.Thing(n); $effect(() => { new lib.Thing(box); });'))).toBeNull();
  expect(toldOf(app('const box = new lib.Thing(n); $effect(async () => { new lib.Thing(box); return () => {}; });'))).toBeNull();
});

it('nothing is told of the program\'s own values, nor in a program without a library', () => {
  expect(toldOf(app('const wait = 200; $effect(() => { const timer = setTimeout(() => { n++; }, wait); return () => clearTimeout(timer); });'))).toBeNull();
  expect(toldOf(`function open(box) { return () => { box.turn = 0; }; }
export function App(props) { $effect(() => open(props.box)); return <p>hi</p>; }`)).not.toContain('() => ');
});

const hosts: HTMLElement[] = [];
afterEach(() => {
  clearCompiledApps();
  for (const host of hosts.splice(0)) host.remove();
});

/** Press the button of `App` twice. Gives how often the effect ran, and the text, at first and after each. */
async function pressed(name: string, source: string): Promise<string[]> {
  const output = compileModules({ './App.tsx': source }, { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
  const directory = join(import.meta.dirname, '../../../tests/out/handed');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `${name}.tsx`);
  writeFileSync(path, output);
  const page = globalThis as typeof globalThis & { opened: number };
  page.opened = 0;
  const module = await import(pathToFileURL(path).href);
  setScheduler((run) => run());
  const root = document.createElement('div');
  document.body.append(root);
  hosts.push(root);
  root.append(module.App(`handed-${name}`, null));
  const seen: string[] = [];
  for (let press = 0; press < 3; press++) {
    if (press > 0) root.querySelector('button')!.click();
    await new Promise((done) => setTimeout(done, 5));
    seen.push(`${page.opened}:${root.querySelector('p')!.textContent}`);
  }
  return seen;
}

const OPEN = 'function open(what) { globalThis.opened++; return () => { globalThis.closed = what; }; }';

it('a view that a component opened with an object from its props stays open as the object changes', async () => {
  const canvas = (effect: string, params: string) => `${LIBRARY} ${OPEN}
function Canvas(${params}) { $effect(() => ${effect}); return <i>canvas</i>; }
export function App() { const box = new lib.Thing(); let far = 1;
  return <main><Canvas box={box} far={far} /><p>{box.turn}</p><button onClick={() => { box.turn++; }}>go</button></main>; }`;
  expect(await pressed('props', canvas('open(props.box)', 'props'))).toEqual(['1:0', '1:1', '1:2']);
  expect(await pressed('names', canvas('open(box)', '{ box }'))).toEqual(['1:0', '1:1', '1:2']);
});

it('it is opened again with another object, or as another prop that it goes by changes', async () => {
  const app = (box: string, click: string) => `${LIBRARY} ${OPEN}
function Canvas(props) { $effect(() => { const close = open(props.box); if (props.far > 9) return; return close; }); return <i>canvas</i>; }
export function App() { let n = 0; ${box} let far = 1;
  return <main><Canvas box={box} far={far} /><p>{n}</p><button onClick={() => { n++; ${click} }}>go</button></main>; }`;
  expect(await pressed('another', app('const box = new lib.Thing(n);', ''))).toEqual(['1:0', '2:1', '3:2']);
  expect(await pressed('far', app('const box = new lib.Thing();', 'far++;'))).toEqual(['1:0', '2:1', '3:2']);
});

it('one opened with a member of what a function gave stays open too', async () => {
  expect(await pressed('member', `${LIBRARY} ${OPEN}
function make() { const box = new lib.Thing(); const world = new lib.Thing(box); return { box, world }; }
export function App() { const all = make(); $effect(() => open(all.world));
  return <main><p>{all.world.of.turn}</p><button onClick={() => { all.box.turn++; }}>go</button></main>; }`)).toEqual(['1:0', '1:1', '1:2']);
});

it('one opened with data of the program from its props is opened again as that changes', async () => {
  expect(await pressed('data', `${LIBRARY} ${OPEN}
function Canvas(props) { $effect(() => open(props.row)); return <i>canvas</i>; }
export function App() { const row = { turn: 0 };
  return <main><Canvas row={row} /><p>{row.turn}</p><button onClick={() => { row.turn++; }}>go</button></main>; }`)).toEqual(['1:0', '2:1', '3:2']);
});
