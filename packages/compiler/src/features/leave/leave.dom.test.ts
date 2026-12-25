/**
 * `leave` compiled (`core/plan/jsx.ts` PROPERTIES, `core/emit/sites.ts`): never an attribute, and an
 * element a condition, a list or an expression child removes stays until its exit ends
 * (`runtime/src/leave.ts`). happy-dom runs no CSS animations, so the class form ends at once here;
 * the function form shows the waiting.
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

async function mount(source: string, optimize: boolean) {
  const code = compileModules({ './App.tsx': source }, { runtimePath: '@auwla/runtime/testing', optimize })['./App.tsx']!;
  const directory = join(import.meta.dirname, '../../../tests/out/leave');
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `case-${sequence++}.js`);
  writeFileSync(file, code);
  const module = await import(pathToFileURL(file).href);
  setScheduler((run) => run());
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  host.append(module.App('leave', null));
  return { module, host, code };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const click = (host: HTMLElement, selector: string) => (host.querySelector(selector) as HTMLElement).click();

const modes = [
  { mode: 'optimized', optimize: true },
  { mode: 'general', optimize: false },
];

/** A function exit the test ends: `exits` holds each leaving element and how to finish it. */
const EXIT = `
  export const exits = [];
  function exit(element) {
    return new Promise((resolve) => exits.push({ element, resolve }));
  }
`;

it.each(modes)('keeps the live conditional row through a move, empty branch and exit ($mode)', async ({ optimize }) => {
  const { module, host } = await mount(`${EXIT}
    function Row({item}) {
      return <>{item.shown ? <i leave={exit}>{item.id}</i> : null}</>;
    }
    export function App() {
      let items = [{id: 1, shown: true}, {id: 2, shown: false}];
      return <main><section>{items.map(item => <Row key={item.id} item={item}/>)}</section>
        <button id="swap" onClick={() => items = [{id: 2, shown: true}, items[0]]}/>
        <button id="hide" onClick={() => items = [{id: 2, shown: false}, items[1]]}/>
        <button id="clear" onClick={() => items = []}/>
      </main>;
    }`, optimize);
  const section = host.querySelector('section')!;
  const first = section.querySelector('i');
  click(host, '#swap');
  expect(section.textContent).toBe('21');
  expect(section.lastElementChild).toBe(first);
  click(host, '#hide');
  expect(module.exits).toHaveLength(1);
  expect(section.textContent).toBe('21');
  module.exits[0].resolve();
  await settle();
  expect(section.textContent).toBe('1');
  click(host, '#clear');
  expect(module.exits).toHaveLength(2);
  expect(first!.isConnected).toBe(true);
  module.exits[1].resolve();
  await settle();
  expect(section.childNodes.length).toBe(2);
});

it.each(modes)("doesn't write leave as an attribute ($mode)", async ({ optimize }) => {
  const { host, code } = await mount(`
    export function App() {
      return <p class="panel" leave="closing">"Hello"</p>;
    }
  `, optimize);
  expect(host.innerHTML).toBe('<p class="panel">"Hello"</p>');
  expect(code).toContain('setLeave(');
});

it.each(modes)('keeps a branch an if removes until its exit ends ($mode)', async ({ optimize }) => {
  const { module, host } = await mount(`${EXIT}
    export function App() {
      let open = true;
      return (
        <main>
          <button onClick={() => { open = !open; }}>toggle</button>
          {open ? <p class="panel" leave={exit}>panel</p> : <span>closed</span>}
        </main>
      );
    }
  `, optimize);
  click(host, 'button');
  // The panel is leaving, out of reach; the other branch is already beside it.
  const panel = host.querySelector('p')!;
  expect(panel).not.toBeNull();
  expect(panel.inert).toBe(true);
  expect(host.querySelector('span')).not.toBeNull();
  expect(module.exits.map((exit: { element: Element }) => exit.element)).toEqual([panel]);

  module.exits[0].resolve();
  await settle();
  expect(host.querySelector('p')).toBeNull();
  expect(host.querySelector('span')!.textContent).toBe('closed');
});

it.each(modes)('keeps a removed list row until its exit ends ($mode)', async ({ optimize }) => {
  const { module, host } = await mount(`${EXIT}
    export function App() {
      let items = ['a', 'b', 'c'];
      return (
        <main>
          <button onClick={() => { items = items.filter((item) => item !== 'b'); }}>remove</button>
          <ul>{items.map((item) => <li key={item} leave={exit}>{item}</li>)}</ul>
        </main>
      );
    }
  `, optimize);
  click(host, 'button');
  expect([...host.querySelectorAll('li')].map((row) => row.textContent)).toEqual(['a', 'b', 'c']);
  expect(module.exits).toHaveLength(1);
  module.exits[0].resolve();
  await settle();
  expect([...host.querySelectorAll('li')].map((row) => row.textContent)).toEqual(['a', 'c']);
});

it.each(modes)('adds the class and removes the element when no animation runs ($mode)', async ({ optimize }) => {
  const { host } = await mount(`
    export function App() {
      let open = true;
      return (
        <main>
          <button onClick={() => { open = false; }}>close</button>
          {open && <p leave="closing">panel</p>}
        </main>
      );
    }
  `, optimize);
  const panel = host.querySelector('p')!;
  click(host, 'button');
  expect(panel.classList.contains('closing')).toBe(true);
  await settle();
  expect(panel.isConnected).toBe(false);
});

it.each(modes)('takes leave from a spread too ($mode)', async ({ optimize }) => {
  const { module, host } = await mount(`${EXIT}
    export function App() {
      let open = true;
      const props = { class: 'panel', leave: exit };
      return (
        <main>
          <button onClick={() => { open = false; }}>close</button>
          {open && <p {...props}>panel</p>}
        </main>
      );
    }
  `, optimize);
  expect(host.querySelector('p')!.hasAttribute('leave')).toBe(false);
  click(host, 'button');
  expect(host.querySelector('p')).not.toBeNull();
  module.exits[0].resolve();
  await settle();
  expect(host.querySelector('p')).toBeNull();
});

// Two reviews of `a12c9402`: nodes inside a closing branch leave with it, unless a cleanup of the
// branch moves them out first, a later sibling's included. The case harness's reference renderer
// keeps the moved rows, so the compiled app is checked here.
it.each(modes)('removes the rows when a later sibling ref cleanup moves their list out of the closing branch ($mode)', async ({ optimize }) => {
  const { host } = await mount(`
    function List() {
      const items = ['a', 'b'];
      return <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>;
    }
    function Toolbar() {
      function moveList(node) {
        return () => {
          const list = node.closest('section')?.querySelector('ul');
          if (list) document.querySelector('#parking').append(list);
        };
      }
      return <div ref={moveList} />;
    }
    export function App() {
      let show = true;
      return <main>
        <aside id="parking"></aside>
        {show && <section><List /><Toolbar /></section>}
        <button onClick={() => show = false}>close</button>
      </main>;
    }
  `, optimize);
  expect(host.querySelectorAll('li')).toHaveLength(2);
  click(host, 'button');
  await settle();
  expect(host.querySelector('section')).toBeNull();
  expect(host.querySelector('#parking ul')).not.toBeNull();
  expect(host.querySelectorAll('li')).toHaveLength(0);
});
