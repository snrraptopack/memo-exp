/**
 * The one runtime `catch` (`wiki/decisions.md`, 2026-11-11; `onUnresolvedRead` in
 * `packages/data/src/source-readiness.ts`) turns only a read of a source that has not loaded, or
 * that failed, into waiting. Any other error inside the same guarded read is the program's own and
 * still throws. The behaviour cases are in `tests/cases/sources.unnamed.test.ts`; the harness there
 * cannot expect an error, so the rethrow is checked here.
 */
import { afterEach, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setScheduler } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../../tests/harness/compilers';
import { compileModules } from '../../pipeline';

const hosts: HTMLElement[] = [];
let sequence = 0;
afterEach(() => {
  clearCompiledApps();
  for (const host of hosts.splice(0)) host.remove();
});

async function load(source: string): Promise<{ App: (id: string, parent: null) => Node }> {
  const directory = join(import.meta.dirname, '../../../tests/out/unnamed-reads');
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `case-${sequence++}.js`);
  writeFileSync(file, compileModules({ './App.tsx': source }, { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!);
  setScheduler((run) => run());
  return import(pathToFileURL(file).href);
}

function mount(App: (id: string, parent: null) => Node): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  host.append(App(`unnamed-${sequence}`, null));
  return host;
}

it('an error that is not about a source still throws from a guarded read', async () => {
  const { App } = await load(`
    import { $read, Group } from '@auwla/data';
    const sources = new Map([['user', $read(new Promise(() => {}))]]);
    export function App() {
      return <Group pending={() => <p>loading</p>}><p>{sources.get('missing').name}</p></Group>;
    }`);
  expect(() => mount(App)).toThrow(TypeError);
});

it('the same read waits when what it reaches is a source still loading', async () => {
  const { App } = await load(`
    import { $read, Group } from '@auwla/data';
    const sources = new Map([['user', $read(new Promise(() => {}))]]);
    export function App() {
      return <Group pending={() => <p>loading</p>}><p>{sources.get('user').name}</p></Group>;
    }`);
  expect(mount(App).querySelector('p')?.textContent).toBe('loading');
});

it.each([
  ['let previous = $snapshot(query.count);', ''],
  ['let { other, count: previous } = $snapshot(query);',
    '<button id="take" onClick={() => { other = 9; }}>Take</button>'],
])('takes a waiting snapshot once before replaying its builder (%s)', async (declaration, take) => {
  const { App } = await load(`
    import { $read, Group } from '@auwla/data';
    export function App() {
      const response = Promise.withResolvers();
      const query = $read(response.promise);
      ${declaration}
      let count = 0;
      if (count > 0 && previous >= 0) previous += count;
      return <main>
        <Group pending={() => <i>loading</i>}><output>{previous}</output></Group>
        ${take}
        <button id="resolve" onClick={() => response.resolve({ other: 0, count: 4 })}>Resolve</button>
        <button id="add" onClick={() => count++}>Add</button>
      </main>;
    }
  `);
  const host = mount(App);
  const value = () => host.querySelector('output')?.textContent;
  expect(value()).toBe('loading');

  host.querySelector<HTMLButtonElement>('#take')?.click();
  host.querySelector<HTMLButtonElement>('#resolve')!.click();
  await Bun.sleep(0);
  expect(value()).toBe('4');

  host.querySelector<HTMLButtonElement>('#add')!.click();
  expect(value()).toBe('5');
  host.querySelector<HTMLButtonElement>('#add')!.click();
  expect(value()).toBe('7');
});

it('re-runs a debounced setTimeout $effect on reactive state changes alongside a data source', async () => {
  const { App } = await load(`
    import { $read, Group } from '@auwla/data';
    const DELAY_MS = 15;
    export function App() {
      let query = '';
      let settledQuery = '';
      let runs = 0;
      let cleanups = 0;
      const match = $read(Promise.resolve('match:' + settledQuery));

      $effect(() => {
        const next = query;
        runs += 1;
        const timer = setTimeout(() => {
          settledQuery = next;
        }, DELAY_MS);
        return () => {
          cleanups += 1;
          clearTimeout(timer);
        };
      });

      return <main>
        <Group pending={() => <i>loading</i>}><output>{match}</output></Group>
        <span id="runs">{runs}</span>
        <span id="cleanups">{cleanups}</span>
        <button id="a" onClick={() => { query = 'alpha'; }}>a</button>
        <button id="b" onClick={() => { query = 'beta'; }}>b</button>
      </main>;
    }
  `);

  const host = mount(App);
  await Bun.sleep(30);
  expect(host.querySelector('output')?.textContent).toBe('match:');
  const initialRuns = Number(host.querySelector('#runs')?.textContent);

  host.querySelector<HTMLButtonElement>('#a')!.click();
  host.querySelector<HTMLButtonElement>('#b')!.click();
  await Bun.sleep(40);

  expect(host.querySelector('output')?.textContent).toBe('match:beta');
  expect(Number(host.querySelector('#runs')?.textContent)).toBeGreaterThan(initialRuns);
  expect(Number(host.querySelector('#cleanups')?.textContent)).toBeGreaterThanOrEqual(2);
});
