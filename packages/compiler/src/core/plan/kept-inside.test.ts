/** Which functions keep their values to themselves (`wiki/compiler/state-and-derived.md`, "What a function keeps to itself"). */
import { afterEach, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setScheduler } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../../tests/harness/compilers';
import { compileModules } from '../../pipeline';

const hosts: HTMLElement[] = [];
afterEach(() => {
  clearCompiledApps();
  for (const host of hosts.splice(0)) host.remove();
});

/** What `open` is compiled to, beside a component that calls it in an effect. */
function compiled(open: string, around = ''): string {
  return compileModules({
    './App.tsx': `import { open } from './scene';
export function App() {
  let speed = 1;
  let scene: ReturnType<typeof open>;
  $effect(() => { scene = open({ speed: 1 }); });
  $effect(() => { scene?.set?.(speed); });
  return <button onClick={() => { speed++; }}>{speed}</button>;
}`,
    './scene.ts': `import { Mesh, Loop } from 'three';\n${around}\nexport function open(wanted) {\n${open}\n}`,
  }, { entries: ['./App.tsx'] })['./scene.ts']!;
}

/** `places` is the value each case is about: it has a reader where somebody may go by it. */
const isKept = (open: string, around = ''): boolean => !/_read_places\b/.test(compiled(open, around));

const FRAME = 'new Loop().run(() => { places[0] += 1; });';

const KEPT: Record<string, string> = {
  'an object of functions that give nothing back': `const places = new Float32Array(9); ${FRAME} return { set(to) { places[1] = to; }, close() { places.fill(0); } };`,
  'a function that gives nothing back': `const places = [0, 0]; ${FRAME} return () => { places.length = 0; };`,
  'nothing at all': `const places = [0, 0]; ${FRAME}`,
  'a function that ends what was begun': `let places = 0; let frame = requestAnimationFrame(function turn() { places++; frame = requestAnimationFrame(turn); }); return { set(to) { places = to; }, close: () => cancelAnimationFrame(frame) };`,
  'a number, handed to a package': `let places = 0; const box = new Mesh(); return { set(to) { places = to; box.move(places); } };`,
  'a number, handed to a function of the program that says it takes one': 'let places = 0; return { set(to) { places = to; tell(places); } };',
  'an array, handed to a package': 'const places = [0]; const box = new Mesh(); return { set(to) { places[0] = to; box.move(places); } };',
};

for (const [what, open] of Object.entries(KEPT)) {
  it(`keeps its values: ${what}`, () => {
    expect(isKept(open, 'let told = 0; export const heard = () => told; function tell(count: number) { told = count; }')).toBe(true);
  });
}

const GIVEN: Record<string, string> = {
  'a getter': 'const places = [0]; return { set(to) { places[0] = to; }, get places() { return places; } };',
  'a function that returns it': 'const places = [0]; return { set(to) { places[0] = to; }, get: () => places };',
  'a function that returns a number of it': 'let places = 0; return { set(to) { places = to; }, get: () => places };',
  'the value itself': 'const places = [0]; return { set(to) { places[0] = to; }, places };',
  'a name outside': 'const places = [0]; shown = places; return { set(to) { places[0] = to; } };',
  'a name outside, of a number': 'let places = 0; return { set(to) { places = to; shown = places; } };',
  'an object that it was given': 'const places = [0]; wanted.list = places; return { set(to) { places[0] = to; } };',
  'a function of the program': 'const places = [0]; keep(places); return { set(to) { places[0] = to; } };',
  'a function that it was given': 'const places = [0]; return { set(to) { places[0] = to; wanted.said(places); } };',
  'an error': 'const places = [0]; return { set(to) { places[0] = to; if (to > 9) throw places; } };',
  'an object outside, by the browser': 'const places = [0]; Object.assign(wanted, { places }); return { set(to) { places[0] = to; } };',
  'an object outside, that was put into its own list': 'const places = [0]; const rows = [wanted]; rows[0].list = places; return { set(to) { places[0] = to; } };',
  'the same, by a second name of the list': 'const places = [0]; const rows = []; const same = rows; same.push(wanted); rows[0].list = places; return { set(to) { places[0] = to; } };',
  'the same, by a function of its own': 'const places = [0]; const rows = []; const add = (list, one) => { list.push(one); }; add(rows, wanted); rows[0].list = places; return { set(to) { places[0] = to; } };',
  'a list of the program that is searched': 'const places = [0]; wanted.items.push(places); return { set(to) { places[0] = to; } };',
  'a function that is given out and reads it': 'const places = [0]; wanted.read = () => places; return { set(to) { places[0] = to; } };',
};

for (const [what, open] of Object.entries(GIVEN)) {
  it(`does not keep what is given to ${what}`, () => {
    expect(isKept(open, 'let shown; export const heard = () => shown; const kept = []; export const all = () => kept.length; function keep(one) { kept.push(one); }')).toBe(false);
  });
}

it('has an effect run again for what a function that it calls only reads', () => {
  expect(isKept('let places = 0; new Loop().run(() => { places++; }); return { set() { document.title = String(places); } };')).toBe(false);
});

it('has an effect run again for a text that a function only hands to the browser', () => {
  expect(isKept('let places = [0]; new Loop().run((next) => { places = [next]; }); return { set() { console.log(JSON.stringify(places)); } };')).toBe(false);
});

it('does not watch a counter around a call', () => {
  const output = compiled('const box = new Mesh(); return { set(to) { for (let index = 0; index < to; index++) box.turn(index); } };');
  expect(output).not.toContain('() => index');
});

let runs = 0;
/** Mounts `files`, and gives what the page shows and a way to press its buttons. */
async function mounted(files: Record<string, string>) {
  const output = compileModules(files, { runtimePath: '@auwla/runtime/testing', entries: ['./App.tsx'] });
  const directory = join(import.meta.dirname, `../../../tests/out/kept-inside-${runs++}`);
  mkdirSync(directory, { recursive: true });
  for (const [name, code] of Object.entries(output)) writeFileSync(join(directory, name), code.replaceAll("'./scene'", "'./scene.ts'").replaceAll('"./scene"', '"./scene.ts"'));
  const module = await import(pathToFileURL(join(directory, 'App.tsx')).href);
  setScheduler((run) => run());
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  host.append(module.App(`kept-inside-${runs}`, null));
  await new Promise((done) => setTimeout(done));
  return {
    text: () => host.querySelector('p')!.textContent,
    press: async (index: number) => {
      host.querySelectorAll('button')[index]!.click();
      await new Promise((done) => setTimeout(done));
    },
  };
}

/** A library that calls back when told to, and keeps what it is given. */
const LIBRARY = `const lib = new Function('return { Loop: class Loop { constructor() { this.turns = 0; } note(what) { globalThis.keptInside.seen.push(what); } run(each) { this.each = each; } frame() { this.turns++; this.each?.(this.turns); } fill(list) { list[0] = this.turns; } } };')();`;

it('does not run an effect again for each frame of a scene that it sets', async () => {
  const seen: unknown[] = [];
  Object.assign(globalThis, { keptInside: { seen, frame: () => {} } });
  const page = await mounted({
    './App.tsx': `import { open } from './scene';
export function App() {
  let speed = 1; let frames = 0; let scene;
  $effect(() => { const opened = open((count) => { frames = count; }); scene = opened; return () => { opened.close(); }; });
  $effect(() => { scene?.set(speed); });
  return <main><p>{speed}:{frames}</p><button onClick={() => { speed++; }}>faster</button></main>;
}`,
    './scene.ts': `${LIBRARY}
export function open(said: (count: number) => void) {
  const places = new Float32Array(4); let there = 0; let turned = 0; const loop = new lib.Loop();
  loop.run(() => { turned++; places[0] = places[0]! + there; if (places[0]! >= 6) said(places[0]!); });
  globalThis.keptInside.frame = () => { loop.frame(); };
  return { set(to) { loop.note(to); there = to; turned = 0; places[1] = turned; }, close() { places.fill(0); loop.run(null); } };
}`,
  });
  const { frame } = (globalThis as any).keptInside;
  expect(seen).toEqual([1]);
  for (let count = 0; count < 5; count++) frame();
  expect(seen).toEqual([1]);
  expect(page.text()).toBe('1:0');
  // What it says to the page is shown, and what the page tells it is used.
  frame();
  await new Promise((done) => setTimeout(done));
  expect(page.text()).toBe('1:6');
  await page.press(0);
  frame();
  await new Promise((done) => setTimeout(done));
  expect(page.text()).toBe('2:8');
  expect(seen).toEqual([1, 2]);
});

it('shows what a scene changes of the program\'s own, though it holds it in a list of its own', async () => {
  const page = await mounted({
    './App.tsx': `import { open } from './scene';
export function App() {
  const store = { total: 0, add(more) { this.total += more; } }; const row = { hits: 0 }; let scene;
  $effect(() => { scene = open(store, row); });
  return <main><p>{store.total}:{row.hits}</p><button onClick={() => scene.set(2)}>add</button><button onClick={() => scene.hit()}>hit</button></main>;
}`,
    './scene.ts': `${LIBRARY}
export function open(store, row) {
  const stores = [store]; const rows = []; rows.push(row); const places = [0]; const loop = new lib.Loop();
  loop.run(() => { rows[0].hits++; });
  return { set(to) { places[0] = to; stores[0].add(places[0]); }, hit() { loop.frame(); } };
}`,
  });
  expect(page.text()).toBe('0:0');
  await page.press(0);
  expect(page.text()).toBe('2:0');
  await page.press(1);
  expect(page.text()).toBe('2:1');
  await page.press(0);
  await page.press(1);
  expect(page.text()).toBe('4:2');
});

it('shows what a library writes into the program\'s own numbers', async () => {
  const page = await mounted({
    './App.tsx': `${LIBRARY}
export function App() {
  const numbers = new Float32Array(2000); const loop = new lib.Loop();
  return <main><p>{numbers[0]}:{numbers.length}</p><button onClick={() => { loop.frame(); loop.fill(numbers); }}>go</button></main>;
}`,
  });
  expect(page.text()).toBe('0:2000');
  await page.press(0);
  expect(page.text()).toBe('1:2000');
  await page.press(0);
  expect(page.text()).toBe('2:2000');
});
