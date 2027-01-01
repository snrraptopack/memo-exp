/**
 * The devtools (`wiki/devtools.md`): turn on, point, select, copy. They are built as they are published, and run over a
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
import * as records from '../../runtime/src/hot';
import { noteSite, noteStates } from '../../runtime/src/site-notes';
import { builtDevtools, emptyFolder, press, rows, settle, words, type StartDevtools } from './helpers';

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
  window.localStorage.clear();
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
  const n = nextKey++;
  function TodoItem(id: string, parent: string | null, props: PropsCell) {
    const item = document.createElement('li');
    const box = document.createElement('input');
    box.type = 'checkbox';
    const text = document.createElement('span');
    text.textContent = String((props.value as { text: string }).text);
    item.append(box, text);
    item.addEventListener('click', () => clicks++);
    // As a development build notes them (`compiler/src/core/emit/sites.ts`).
    noteSite(box, 'property', 'checked', 'todo.done', ['todo.done'], [], [], `./TodoItem${n}.tsx:9`);
    noteSite(box, 'event', 'click', '() => onToggle(todo)', [], [], [], `./TodoItem${n}.tsx:9`);
    noteSite(text, 'text', '', 'todo.text', ['todo.text'], [], [], `./TodoItem${n}.tsx:10`);
    noteStates(id, [['isOpen', 'state', 8, () => false, []]]);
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
  records.componentSource(`./TodoItem${n}.tsx#TodoItem`, 7);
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

const { componentAt, inspectComponent, makerOf, mountedComponents, onCommit, onRender, onWrite, sitesOn, sitesUnder, sitesWithin, statesOf } = records;
const inspector = { componentAt, inspectComponent, makerOf, mountedComponents, onCommit, onRender, onWrite, sitesOn, sitesUnder, sitesWithin, statesOf };

/** Start the devtools; their page-wide listeners attach when their root's ref mounts. */
async function start(): Promise<ShadowRoot> {
  started.push(startDevtools({ document, inspector }));
  await settle();
  return document.querySelector('auwla-devtools')!.shadowRoot!;
}

const key = (init: { code?: string; key?: string; altKey?: boolean }) => press(document.body, init);
const turnOn = () => key({ code: 'KeyA', altKey: true });

async function hover(element: Element): Promise<void> {
  element.dispatchEvent(new window.PointerEvent('pointermove', { bubbles: true, composed: true }) as unknown as Event);
  await settle();
}

async function click(element: Element): Promise<void> {
  (element as HTMLElement).click();
  await settle();
}

const button = (shadow: ShadowRoot, text: string) => [...shadow.querySelectorAll('button')].find((found) => words(found).startsWith(text))!;
const title = (shadow: ShadowRoot) => shadow.querySelector('.panel h1')?.textContent;
const tip = (shadow: ShadowRoot) => shadow.querySelector('.tip')!.textContent;

it('waits in a corner until turned on, with Alt A or the button, and Esc turns it off', async () => {
  page();
  const shadow = await start();
  expect(shadow.querySelector('.launcher')).not.toBeNull();
  expect(shadow.querySelector('.toolbar')).toBeNull();

  await turnOn();
  expect(shadow.querySelector('.launcher')).toBeNull();
  expect(shadow.querySelector('.toolbar')).not.toBeNull();
  expect(tip(shadow)).toBe('Click the part of the page you mean.');

  await key({ key: 'Escape' });
  expect(shadow.querySelector('.toolbar')).toBeNull();

  await click(shadow.querySelector('.launcher')!);
  expect(shadow.querySelector('.toolbar')).not.toBeNull();
});

it('names the component under the pointer, with its element', async () => {
  const { host } = page();
  const shadow = await start();
  await turnOn();
  await hover(host.querySelector('span')!);
  const tag = shadow.querySelector('.tag')!;
  expect(tag.textContent).toContain('TodoItem');
  expect(tag.textContent).toContain('span');

  await hover(host.querySelector('ul')!);
  expect(shadow.querySelector('.tag')!.textContent).toContain('TodoList');
});

it('selects on click without the app seeing the click, and tells of the part and its component', async () => {
  const { host, clicks } = page();
  const shadow = await start();
  await turnOn();
  await click(host.querySelector('span')!);
  expect(clicks()).toBe(0);

  const panel = shadow.querySelector('.panel')!;
  expect(title(shadow)).toBe('TodoItem');
  expect(words(panel.querySelector('.crumbs')!)).toBe('TodoList ›');
  expect(panel.querySelector('.title > .at')!.textContent).toMatch(/^TodoItem\d+\.tsx:7$/);
  // Selecting the text shows what it shows, not the checkbox beside it: by name, with what is there now and its line.
  expect(rows(panel, 'What it shows')).toEqual([expect.stringMatching(/^todo\.text \| text of <span> "Write release notes" TodoItem\d+\.tsx:10$/)]);
  expect(rows(panel, 'What TodoItem holds')).toEqual(['state isOpen | false']);
  expect(rows(panel, 'Props')).toEqual(['text | "Write release notes"', 'done | false', 'onToggle | ƒ toggle']);

  // Around it, and back to where it came from.
  await press(document.body, { key: 'ArrowUp', altKey: true });
  await press(document.body, { key: 'ArrowUp', altKey: true });
  expect(title(shadow)).toBe('TodoList');
  await click(button(shadow, '↓ Inside'));
  await click(button(shadow, '↓ Inside'));
  expect(rows(shadow.querySelector('.panel')!, 'What it shows')).toHaveLength(1);
});

it('selects one part after another, until V gives the page its clicks', async () => {
  const { host, clicks } = page();
  const shadow = await start();
  let presses = 0;
  host.addEventListener('mousedown', () => presses++);
  const pressMouse = (element: Element) => element.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }) as unknown as Event);

  await turnOn();
  await click(host.querySelector('span')!);
  expect(title(shadow)).toBe('TodoItem');
  await click(host.querySelector('ul')!);
  expect(title(shadow)).toBe('TodoList');
  pressMouse(host.querySelector('span')!);
  await click(host.querySelector('span')!);
  expect(title(shadow)).toBe('TodoItem');
  expect(tip(shadow)).toBe('Click another part, or press V to use the page.');
  expect([clicks(), presses]).toEqual([0, 0]);

  await key({ key: 'v' });
  pressMouse(host.querySelector('span')!);
  await click(host.querySelector('span')!);
  await click(host.querySelector('ul')!);
  expect([clicks(), presses]).toEqual([1, 1]);
  expect(title(shadow)).toBe('TodoItem');
  // Nothing follows the pointer either.
  await hover(host.querySelector('span')!);
  expect(shadow.querySelector('.tag')).toBeNull();

  await key({ key: 'v' });
  await click(host.querySelector('ul')!);
  expect(clicks()).toBe(1);
  expect(title(shadow)).toBe('TodoList');
});

it('puts what is wanted and where into one report: a part with a note stays when another is selected', async () => {
  const { host } = page();
  const shadow = await start();
  let copied = '';
  Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied = text; } } });
  const write = async (text: string) => {
    const field = shadow.querySelector('textarea')!;
    field.focus();
    // The keys are for the field: `c` copies nothing, `v` picks nothing.
    for (const letter of 'cv') await press(field, { key: letter });
    field.value = text;
    field.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    await settle();
  };

  await turnOn();
  await key({ key: 'c' });
  expect(tip(shadow)).toContain('Select a part or observe the page first');

  await click(host.querySelector('input')!);
  // Selected only to look at: it is replaced.
  await click(host.querySelector('span')!);
  expect(shadow.querySelector('footer .sub')!.textContent).toBe('In the report: 1 part');
  await write('Cross it out once it is done');
  expect(copied).toBe('');
  await click(host.querySelector('ul')!);
  expect(shadow.querySelector('footer .sub')!.textContent).toBe('In the report: 2 parts');
  expect([...shadow.querySelectorAll('.chip')].map(words)).toEqual(['1 <span> "Write release notes" ×', '2 <ul> "Write release notes" ×']);
  expect([...shadow.querySelectorAll('.mark')].map((mark) => mark.textContent)).toEqual(['1', '2']);

  await click(button(shadow, 'Copy for your agent'));
  expect(tip(shadow)).toBe('Copied 2 parts. Paste it to your agent.');
  expect(copied).toContain('Page: http://localhost:3000/');
  expect(copied).toMatch(/## 1\. <span> "Write release notes" in TodoItem\n\n\*\*What I want:\*\* Cross it out once it is done\n\n- Component: TodoItem, `TodoItem\d+\.tsx:7`, inside TodoList `TodoList\d+\.tsx`\n- Element: `<span>Write release notes<\/span>`/);
  expect(copied).toMatch(/- Shows:\n  - text of <span>: "Write release notes" from `todo\.text`, `TodoItem\d+\.tsx:10`/);
  expect(copied).toContain('- TodoItem holds:\n  - `isOpen` (state, line 8): false\n- Props:\n  - `text`: "Write release notes"');
  expect(copied).toContain('## 2. <ul> "Write release notes" in TodoList');

  // Out of the report again.
  await click(shadow.querySelector('.chip button:last-child')!);
  expect(shadow.querySelectorAll('.chip')).toHaveLength(0);
  expect(shadow.querySelector('footer .sub')!.textContent).toBe('In the report: 1 part');
});

it('takes no part in the page: it has a runtime of its own, and looks only after the page is done', async () => {
  const imports = [...readFileSync(join(out, 'devtools.js'), 'utf8').matchAll(/^import .* from "(.+)";$/gm)];
  expect(imports.map(([, specifier]) => specifier)).toEqual(['@auwla/runtime/hot']);

  const { host, rename } = page();
  await start();
  await turnOn();
  await click(host.querySelector('li')!);

  let looked = 0;
  const own = { componentAt: inspector.componentAt, sitesWithin: inspector.sitesWithin };
  inspector.componentAt = (node) => { looked++; return own.componentAt(node); };
  inspector.sitesWithin = (element) => { looked++; return own.sitesWithin(element); };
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
    Object.assign(inspector, own);
  }
});

it('follows the page: the panel shows the props after an update, and says when a part left', async () => {
  const { host, rename } = page();
  const shadow = await start();
  await turnOn();
  await click(host.querySelector('li')!);
  expect(rows(shadow.querySelector('.panel')!, 'Props')[0]).toBe('text | "Write release notes"');

  rename('Ship the devtools');
  await settle();
  expect(rows(shadow.querySelector('.panel')!, 'Props')[0]).toBe('text | "Ship the devtools"');

  host.querySelector('li')!.remove();
  rename('Gone');
  await settle();
  expect(shadow.querySelector('.panel .empty')!.textContent).toBe('The part you selected is no longer on the page.');
  expect(shadow.querySelector('.box.selected')!.getAttribute('style')).toBe('display: none;');
});

it('is one card in a corner: P opens and closes it, and it stays in the corner it is dragged to', async () => {
  page();
  const shadow = await start();
  await turnOn();
  expect(shadow.querySelector('.panel')).toBeNull();
  await click(button(shadow, 'Show'));
  expect(shadow.querySelector('.panel .empty')!.textContent).toBe('Click the part of the page you mean.');
  await key({ key: 'v' });
  expect(shadow.querySelector('.panel .empty')!.textContent).toBe('Press Select (V), then click the part of the page you mean.');
  await key({ key: 'p' });
  expect(shadow.querySelector('.panel')).toBeNull();

  expect(shadow.querySelector('.dock')!.className).toBe('dock bottom right');
  const bar = shadow.querySelector('.bar')!;
  bar.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 20 }) as unknown as Event);
  // The drag's listeners follow it from an effect, once the update that holds the card ran.
  await settle();
  window.dispatchEvent(new window.PointerEvent('pointermove', { clientX: 300, clientY: 120 }));
  await settle();
  // Where the pointer took it: 290 from the left (300, less the 10 it was grabbed at), 100 down.
  expect(shadow.querySelector('.dock')!.getAttribute('style')).toBe('left: 290px; top: 100px;');
  window.dispatchEvent(new window.PointerEvent('pointerup', {}));
  await settle();
  expect(shadow.querySelector('.dock')!.className).toBe('dock top left');

  started.pop()!.dispose();
  expect((await start()).querySelector('.launcher')!.className).toBe('launcher top left');
});

it('asks the dev server to open the line a component starts on', async () => {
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
    await turnOn();
    await click(host.querySelector('li')!);
    const at = shadow.querySelector('.panel .title > .at')!;
    await click(at);
    expect(asked).toEqual([{ url: `/__aw/open-in-editor?file=${encodeURIComponent(`./${at.textContent!.slice(0, -2)}`)}&line=7`, method: 'POST' }]);
    expect(tip(shadow)).toContain('Editor request sent.');
    expect(shadow.querySelector('.tip a')!.getAttribute('href')).toBe(vscode);

    answer = new Response('<main>App HTML</main>', { headers: { 'content-type': 'text/html' } });
    await click(at);
    expect(tip(shadow)).toBe('This dev server could not reach the editor.');
    expect(shadow.querySelector('.tip a')).toBeNull();
  } finally {
    (window as unknown as { fetch: unknown }).fetch = fetch;
  }
});

it('lets the app have its clicks when off, and ignores its own controls', async () => {
  const { host, clicks } = page();
  const shadow = await start();
  await click(host.querySelector('span')!);
  expect(clicks()).toBe(1);

  await turnOn();
  await click(button(shadow, 'Select'));
  expect(shadow.querySelector('.panel')).toBeNull();
  expect(button(shadow, 'Select').getAttribute('aria-pressed')).toBe('false');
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
