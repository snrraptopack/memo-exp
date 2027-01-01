/**
 * The devtools (`wiki/devtools.md`): turn on, hover, select, inspect. They are built as they are published, and run over a
 * page whose components are the runtime's own development records (`runtime/src/hot.ts`).
 */
import { afterEach, beforeAll, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { createApplicationRuntime, invalidateEntity, registerEntity, runWithApplicationRuntime, setScheduler, type ApplicationRuntime } from '../../runtime/src/kernel';
import { createCompiledValue, defineComponent, type PropsCell } from '../../runtime/src/components';
import { createValueSlot } from '../../runtime/src/render-value';
import { mount } from '../../runtime/src/mount';
import { componentAt, componentSource, inspectComponent, onCommit, onRender, onWrite, sitesOn, sitesUnder, sitesWithin } from '../../runtime/src/hot';
import { noteSite } from '../../runtime/src/site-notes';
import { describe as describeValue, fields } from '../src/describe';
import { builtDevtools, emptyFolder, settle, type StartDevtools } from './helpers';

const window = new Window({ url: 'http://localhost:3000' });
const document = window.document as unknown as Document;
const runtimes: ApplicationRuntime[] = [];
const started: { dispose(): void }[] = [];
const out = emptyFolder('.out');
let startDevtools: StartDevtools;

beforeAll(async () => {
  startDevtools = await builtDevtools(out);
});

afterEach(() => {
  for (const devtools of started.splice(0)) devtools.dispose();
  for (const runtime of runtimes.splice(0)) runtime.dispose();
  document.body.replaceChildren();
});

let nextKey = 0;

/**
 * A page: `TodoList` holding one `TodoItem` with a checkbox; the item's clicks are counted, and
 * `rename` updates the page with new props for the item.
 */
function page(): { host: HTMLElement; clicks: () => number; rename: (text: string) => void } {
  let clicks = 0;
  let text = 'Write release notes';
  let listId = '';
  function TodoItem(id: string, parent: string | null, props: PropsCell) {
    const item = document.createElement('li');
    const box = document.createElement('input');
    box.type = 'checkbox';
    const text = document.createElement('span');
    text.textContent = String((props.value as { text: string }).text);
    item.append(box, text);
    item.addEventListener('click', () => clicks++);
    // As a development build notes them (`compiler/src/core/emit/sites.ts`).
    noteSite(box, 'property', 'checked', 'todo.done', ['todo.done']);
    noteSite(box, 'event', 'click', '() => onToggle(todo)');
    noteSite(text, 'text', '', 'todo.text', ['todo.text']);
    registerEntity({ id, parent, render() {} });
    return item;
  }
  function TodoList(id: string, parentId: string | null) {
    const list = document.createElement('ul');
    const anchor = document.createTextNode('');
    list.append(anchor);
    listId = id;
    const entity = { id, parent: parentId, render: () => show() };
    registerEntity(entity);
    const slot = createValueSlot(anchor, { id, entity, batch: null });
    const show = () => slot.write(createCompiledValue(item, { text, done: false, onToggle: function toggle() {} }));
    show();
    return list;
  }
  const n = nextKey++;
  componentSource(`./TodoItem${n}.tsx#TodoItem`, 7);
  const item = defineComponent(TodoItem, `./TodoItem${n}.tsx#TodoItem`);
  defineComponent(TodoList, `./TodoList${n}.tsx#TodoList`);
  const host = document.createElement('main');
  document.body.append(host);
  const runtime = createApplicationRuntime(undefined, { document });
  runtimes.push(runtime);
  runWithApplicationRuntime(runtime, () => {
    setScheduler((run) => run());
    mount(host, TodoList as never);
  });
  const rename = (next: string) => {
    text = next;
    runWithApplicationRuntime(runtime, () => invalidateEntity(listId));
  };
  return { host, clicks: () => clicks, rename };
}

const inspector = { componentAt, inspectComponent, onCommit, onRender, onWrite, sitesOn, sitesUnder, sitesWithin };

/** Start the devtools; their page-wide listeners attach when their root's ref mounts. */
async function start(): Promise<ShadowRoot> {
  started.push(startDevtools({ document, inspector }));
  await settle();
  return document.querySelector('auwla-devtools')!.shadowRoot!;
}


async function key(init: { code?: string; key?: string; altKey?: boolean }): Promise<void> {
  document.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, ...init }) as unknown as Event);
  await settle();
}

async function hover(element: Element): Promise<void> {
  element.dispatchEvent(new window.PointerEvent('pointermove', { bubbles: true, composed: true }) as unknown as Event);
  await settle();
}

async function click(element: Element): Promise<void> {
  (element as HTMLElement).click();
  await settle();
}

it('waits in a corner until turned on, with Alt A or the button, and Esc turns it off', async () => {
  page();
  const shadow = await start();
  expect(shadow.querySelector('.launcher')).not.toBeNull();
  expect(shadow.querySelector('.toolbar')).toBeNull();

  await key({ code: 'KeyA', altKey: true });
  expect(shadow.querySelector('.launcher')).toBeNull();
  expect(shadow.querySelector('.toolbar')).not.toBeNull();
  expect(shadow.querySelector('.tip')!.textContent).toContain('Hover to see the parts of the page');

  await key({ key: 'Escape' });
  expect(shadow.querySelector('.toolbar')).toBeNull();

  await click(shadow.querySelector('.launcher')!);
  expect(shadow.querySelector('.toolbar')).not.toBeNull();
});

it('names the component under the pointer, with its element', async () => {
  const { host } = page();
  const shadow = await start();
  await key({ code: 'KeyA', altKey: true });
  await hover(host.querySelector('span')!);
  const tag = shadow.querySelector('.tag')!;
  expect(tag.textContent).toContain('TodoItem');
  expect(tag.textContent).toContain('span');

  await hover(host.querySelector('ul')!);
  expect(shadow.querySelector('.tag')!.textContent).toContain('TodoList');
});

it('selects on click without the app seeing the click, and inspects the component', async () => {
  const { host, clicks } = page();
  const shadow = await start();
  await key({ code: 'KeyA', altKey: true });
  await click(host.querySelector('span')!);
  expect(clicks()).toBe(0);

  const panel = shadow.querySelector('.panel')!;
  expect(panel.querySelector('h1')!.textContent).toBe('TodoItem');
  expect(panel.querySelector('.crumbs')!.textContent).toBe('TodoList› TodoItem');
  const section = (title: string) => [...panel.querySelectorAll('section')]
    .find((entry) => entry.querySelector('h2')!.textContent === title)!;
  const props = [...section('Props').querySelectorAll('.kv')].map((row) => row.textContent);
  expect(props).toEqual(['text"Write release notes"', 'donefalse', 'onToggleƒ toggle']);
  expect(shadow.querySelector('.tip')!.textContent).toContain('TodoItem selected');
  // Selecting the text shows what it reads, not the checkbox beside it.
  // Named by the state it reads, with where it shows and what the page shows there now.
  const reads = () => [...section('What this part reads').querySelectorAll('.read')].map((row) => row.textContent);
  expect(reads()).toEqual(['todo.text→ text of <span>"Write release notes"']);
  expect(section('What this part reads').querySelector('.target')!.getAttribute('title')).toBe('todo.text');

  await key({ key: 'Escape' });
  expect(shadow.querySelector('.panel')).toBeNull();
  expect(shadow.querySelector('.toolbar')).not.toBeNull();
});

it('gives the page its clicks again once a part is picked, until V picks another', async () => {
  const { host, clicks } = page();
  const shadow = await start();
  const title = () => shadow.querySelector('.panel h1')!.textContent;
  await key({ code: 'KeyA', altKey: true });
  await click(host.querySelector('span')!);
  expect(clicks()).toBe(0);

  await click(host.querySelector('span')!);
  await click(host.querySelector('ul')!);
  expect(clicks()).toBe(1);
  expect(title()).toBe('TodoItem');

  await key({ key: 'v' });
  await click(host.querySelector('ul')!);
  expect(clicks()).toBe(1);
  expect(title()).toBe('TodoList');

  // Nothing follows the pointer either, when no part is being picked.
  await hover(host.querySelector('span')!);
  expect(shadow.querySelector('.tag')).toBeNull();
});

it('takes no part in the page: it has a runtime of its own, and looks only after the page is done', async () => {
  const imports = [...readFileSync(join(out, 'devtools.js'), 'utf8').matchAll(/^import .* from "(.+)";$/gm)];
  expect(imports.map(([, specifier]) => specifier)).toEqual(['@auwla/runtime/hot']);

  const { host, rename } = page();
  await start();
  await key({ code: 'KeyA', altKey: true });
  await click(host.querySelector('li')!);

  let looked = 0;
  const records = { componentAt: inspector.componentAt, sitesWithin: inspector.sitesWithin };
  inspector.componentAt = (node) => { looked++; return records.componentAt(node); };
  inspector.sitesWithin = (element) => { looked++; return records.sitesWithin(element); };
  try {
    rename('One');
    rename('Two');
    expect(looked).toBe(0);
    await settle();
    const afterUpdates = looked;
    expect(afterUpdates).toBeGreaterThan(0);

    // A scroll moves the boxes, and searches nothing.
    window.dispatchEvent(new window.Event('scroll'));
    await settle();
    expect(looked).toBe(afterUpdates);
  } finally {
    Object.assign(inspector, records);
  }
});

it('follows the page: the panel shows the props after an update, and drops a part that left', async () => {
  const { host, rename } = page();
  const shadow = await start();
  await key({ code: 'KeyA', altKey: true });
  await click(host.querySelector('li')!);
  expect(shadow.querySelector('.panel .kv')!.textContent).toBe('text"Write release notes"');

  rename('Ship the devtools');
  await settle();
  expect(shadow.querySelector('.panel .kv')!.textContent).toBe('text"Ship the devtools"');

  host.querySelector('li')!.remove();
  rename('Gone');
  await settle();
  // The panel stays where the person put it, and says the part left.
  expect(shadow.querySelector('.panel .empty')!.textContent).toBe('The part you selected is no longer on the page.');
  expect(shadow.querySelector('.box.selected')!.getAttribute('style')).toBe('display: none;');
});

it('opens and closes the panel from the toolbar or P, and moves it by its tabs bar', async () => {
  page();
  const shadow = await start();
  await key({ code: 'KeyA', altKey: true });
  expect(shadow.querySelector('.panel')).toBeNull();
  const toggle = [...shadow.querySelectorAll('.toolbar button')].find((button) => button.textContent!.startsWith('Panel'))! as HTMLElement;
  toggle.click();
  await settle();
  expect(shadow.querySelector('.panel .empty')!.textContent).toBe('Click a part of the page to inspect it.');
  await key({ key: 'v' });
  expect(shadow.querySelector('.panel .empty')!.textContent).toBe('Press Select (V), then click a part of the page.');
  await key({ key: 'p' });
  expect(shadow.querySelector('.panel')).toBeNull();
  await key({ key: 'p' });

  const nav = shadow.querySelector('.panel nav')! as HTMLElement;
  nav.dispatchEvent(new window.PointerEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 20 }) as unknown as Event);
  // The drag's listeners follow it from an effect, once the update that holds the panel ran.
  await settle();
  window.dispatchEvent(new window.PointerEvent("pointermove", { clientX: 300, clientY: 120 }));
  window.dispatchEvent(new window.PointerEvent("pointerup", {}));
  await settle();
  const panel = shadow.querySelector('.panel')!;
  expect(panel.className).toBe('panel floating');
  // Where the pointer took it: 290 from the left (300, less the 10 it was grabbed at), 100 down.
  expect(panel.getAttribute('style')).toBe('left: 290px; top: 100px;');
  // A double click puts it back along the right side.
  nav.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }) as unknown as Event);
  await settle();
  expect(shadow.querySelector('.panel')!.className).toBe('panel');
});

it('names the line a component starts on, and asks the dev server to open it', async () => {
  const { host } = page();
  const shadow = await start();
  const asked: { url: string; method: string | undefined }[] = [];
  const fetch = window.fetch;
  const vscode = 'vscode://file/C:/projects/demo/TodoItem.tsx:7';
  let answer = Response.json({ message: 'Editor request sent.', vscode });
  (window as unknown as { fetch: unknown }).fetch = async (url: string, init: RequestInit) => {
    asked.push({ url, method: init.method });
    return answer;
  };
  try {
    await key({ code: 'KeyA', altKey: true });
    await click(host.querySelector('li')!);
    const sub = shadow.querySelector('.panel .sub')!.textContent!;
    expect(sub).toMatch(/^\.\/TodoItem\d+\.tsx:7$/);

    await click(shadow.querySelector('.panel .open')!);
    expect(asked).toEqual([{ url: `/__aw/open-in-editor?file=${encodeURIComponent(sub.slice(0, -2))}&line=7`, method: 'POST' }]);
    const status = shadow.querySelector('.panel [role="status"]')!;
    expect(status.textContent).toContain('Editor request sent.');
    expect(status.querySelector('a')!.getAttribute('href')).toBe(vscode);

    answer = new Response('<main>App HTML</main>', { headers: { 'content-type': 'text/html' } });
    await click(shadow.querySelector('.panel .open')!);
    const fallback = shadow.querySelector('.panel [role="status"]')!;
    expect(fallback.textContent).toContain('could not reach the editor launcher');
    expect(fallback.querySelector('a')).toBeNull();
  } finally {
    (window as unknown as { fetch: unknown }).fetch = fetch;
  }
});

it('lets the app have its clicks when off, and ignores its own controls', async () => {
  const { host, clicks } = page();
  const shadow = await start();
  await click(host.querySelector('span')!);
  expect(clicks()).toBe(1);

  await key({ code: 'KeyA', altKey: true });
  await click(shadow.querySelector('.toolbar .mode')!);
  expect(shadow.querySelector('.panel')).toBeNull();
});

it('leaves the page when disposed', async () => {
  page();
  await start();
  started.pop()!.dispose();
  expect(document.querySelector('auwla-devtools')).toBeNull();
});

it('shares one inspector when development startup and the app both start it', async () => {
  page();
  const first = await start();
  const second = await start();
  expect(first).toBe(second);
  expect(document.querySelectorAll('auwla-devtools')).toHaveLength(1);
});

it('describes values without running the app’s code', () => {
  let ran = false;
  const value = { get secret() { ran = true; return 1; }, list: [1, 2, 3], name: 'x'.repeat(80) };
  expect(fields(value).map((field) => `${field.name}=${field.text}`)).toEqual([
    'secret=getter', 'list=Array(3)', `name="${'x'.repeat(59)}…"`,
  ]);
  expect(describeValue({ a: 1, b: 2, c: 3, d: 4, e: 5 })).toBe('{ a, b, c, d, … }');
  expect(ran).toBe(false);
});
