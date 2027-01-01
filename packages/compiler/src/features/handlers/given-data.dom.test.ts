/**
 * Data that the program did not write itself, handed to the program's own functions: a JSON file's, and a package's. Neither
 * is compared around such a call (`compiled-calls.ts`, `foreign-values.ts`), and the page still follows every change.
 */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { click, closePages, openPage, startPages } from '../../../tests/harness/page';
import { compileModules } from '../../pipeline';

beforeEach(startPages);
afterEach(closePages);

const json = { 'track.json': '{ "items": [{ "t": 0 }] }' };
const view = `export function App() {
  const size = track.items.length;
  return <main>
    <button id="push" onClick={() => { push(); }}>{track.items.length},{size},</button>
    <button id="set" onClick={() => { track.items[0].t = 9; }}>{track.items[0].t}</button>
  </main>;
}`;

it.each([
  ['its own import', {
    './App.tsx': `import track from './track.json'; const push = () => { track.items.push({ t: 1 }); }; ${view}`,
  }],
  ['another module that edits it', {
    './App.tsx': `import track from './track.json'; import { push } from './edit'; ${view}`,
    './edit.ts': `import same from './track.json'; export function push() { same.items.push({ t: 1 }); }`,
  }],
  ['a module that passes it on', {
    './App.tsx': `import { track, push } from './kit'; ${view}`,
    './kit.ts': `import same from './track.json'; export { default as track } from './track.json'; export const push = () => same.items.push({ t: 1 });`,
  }],
])('shows an edit of what a JSON file holds: %s', async (_name, modules) => {
  const host = await openPage('given-data', modules, json);
  expect(host.textContent).toBe('1,1,0');
  await click(host, '#push');
  await click(host, '#set');
  expect(host.textContent).toBe('2,2,9');
});

it('shows an edit of a JSON file that was loaded later', async () => {
  const host = await openPage('given-data', {
    './App.tsx': `export function App() {
      let track = null;
      return <main>
        <button id="load" onClick={async () => { track = (await import('./track.json')).default; }}>load</button>
        <button id="push" onClick={() => { track.items.push({ t: 1 }); }}>push</button>
        <p>{track === null ? '-' : track.items.length}</p>
      </main>;
    }`,
  }, json);
  await click(host, '#load');
  await click(host, '#push');
  expect(host.querySelector('p')!.textContent).toBe('2');
});

it('takes a JSON file for no foreign code', () => {
  const output = Object.values(compileModules({
    './App.tsx': `import track from './track.json';
      import { first } from './first';
      export const load = () => import('pack/more.json').then((module) => module.default);
      export function App() { return <button onClick={() => { unknown.current(first(track.items)); }}>{track.items.length}</button>; }
      const unknown = { current: null };`,
    './first.ts': 'export const first = (items) => items[0];',
  }, { entries: ['./App.tsx'] })).join('\n');
  expect(output).not.toMatch(/fromForeign|watchForeign|callHanded/);
});

/** A package whose first item counts how often it is asked what it holds, as each comparison does. */
const pack = {
  'pack.js': `export const counted = { looks: 0 };
    const first = new Proxy({ t: 0 }, { ownKeys(target) { counted.looks++; return Reflect.ownKeys(target); } });
    let hidden = 0;
    export const track = {
      items: [first, ...Array.from({ length: 40 }, (_, index) => ({ t: index + 1 }))],
      get next() { this.items[1].t += 100; return ++hidden; },
      hidden: () => hidden,
    };`,
};

it('compares what a package made once after any number of calls that are handed it', async () => {
  const host = await openPage('given-data', {
    './App.tsx': `import { counted, track } from './pack.js';
      import { lastAt } from './last';
      export function App() {
        let found = 0;
        return <main>
          <button onClick={() => { for (let n = 0; n < 40; n++) found += lastAt(track.items, n); }}>{found}</button>
          <i onClick={() => { found = counted.looks; }} />
        </main>;
      }`,
    './last.ts': `export function lastAt(items, t) { let at = -1; for (const item of items) { if (item.t <= t) at++; } return at; }`,
  }, pack);
  await click(host, 'i');
  const before = Number(host.querySelector('button')!.textContent);
  await click(host, 'button');
  await click(host, 'i');
  // Before and after each of the 40 calls, it was 80.
  expect(Number(host.querySelector('button')!.textContent) - before).toBeLessThan(10);
});

it('shows what a getter of a package changed as a function of the program read it', async () => {
  const host = await openPage('given-data', {
    './App.tsx': `import { track } from './pack.js';
      import { advance } from './advance';
      export function App() {
        return <button onClick={() => { advance(track); }}>{track.items[1].t},{track.hidden()}</button>;
      }`,
    './advance.ts': 'export function advance(track) { return track.next; }',
  }, pack);
  expect(host.textContent).toBe('1,0');
  await click(host, 'button');
  expect(host.textContent).toBe('101,1');
  await click(host, 'button');
  expect(host.textContent).toBe('201,2');
});
