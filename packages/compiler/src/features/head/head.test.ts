/**
 * `<head>` in markup: its tags reach the document's head and follow what they read, the deepest
 * component's tag wins for each key, `index.html`'s comes back when nothing overrides it, and the
 * compiler stops a `<head>` that holds anything but head tags.
 */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resetScheduler, setScheduler, type MountedApplication } from '@auwla/runtime/testing';
import { compileModules } from '../../pipeline';

const OPTIONS = { entries: ['./App.tsx'], runtimePath: '@auwla/runtime/testing' } as const;
const applications: MountedApplication[] = [];
let sequence = 0;

beforeEach(() => {
  document.head.innerHTML = '<meta charset="utf-8"><title>Site</title><meta name="description" content="The site">';
});

afterEach(() => {
  for (const app of applications.splice(0)) app.unmount();
  resetScheduler();
  document.head.replaceChildren();
});

/** Compile `app`, import it and call its `start(host, ...extra)`, which mounts it. */
async function mountApp(app: string, ...extra: unknown[]): Promise<HTMLElement> {
  const directory = join(import.meta.dirname, '../../../tests/out/head', `build-${sequence++}`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'App.tsx'), compileModules({ './App.tsx': app }, OPTIONS)['./App.tsx']!);
  setScheduler((run) => run());
  const module = await import(pathToFileURL(join(directory, 'App.tsx')).href);
  const host = document.createElement('div');
  document.body.append(host);
  applications.push(module.start(host, ...extra));
  return host;
}

/** The page's title, as the browser shows it. */
function title(): string {
  return document.title;
}

/** The head's tags, as text: what the browser shows and crawlers read. */
function head(): string {
  return [...document.head.children].map((tag) => {
    const attributes = [...tag.attributes].filter((attribute) => attribute.name !== 'data-aw-head')
      .map((attribute) => ` ${attribute.name}="${attribute.value}"`).join('');
    return `<${tag.tagName.toLowerCase()}${attributes}>${tag.textContent}`;
  }).join(' ');
}

it('puts its tags in the document head, follows what they read, and leaves nothing in the page', async () => {
  const host = await mountApp(`
    import { mount } from '@auwla/runtime/testing';
    export function App() {
      let count = 1;
      return (
        <main>
          <head>
            <title>{'Count ' + count}</title>
            <meta name="description" content={'Clicked ' + count} />
          </head>
          <button onClick={() => count++}>more</button>
        </main>
      );
    }
    export function start(host) { return mount(host, App); }
  `);

  // Only the value site's own anchor, a comment, stays where `<head>` was written.
  expect(host.querySelector('main')!.innerHTML.replace(/<!--.*?-->/g, '')).toBe('<button>more</button>');
  expect(head()).toBe('<meta charset="utf-8"> <title>Count 1 <meta name="description" content="Clicked 1">');
  expect(title()).toBe('Count 1');

  host.querySelector('button')!.click();
  expect(title()).toBe('Count 2');
  expect(head()).toContain('<meta name="description" content="Clicked 2">');
  host.remove();
});

it('lets the deepest component win for a key, and brings back what it covered when it goes', async () => {
  const host = await mountApp(`
    import { mount } from '@auwla/runtime/testing';
    function Page() {
      return <section><head><title>Payments</title></head><p>page</p></section>;
    }
    export function App() {
      let open = true;
      return (
        <main>
          <button onClick={() => { open = !open; }}>toggle</button>
          {open && <Page />}
          <head><title>Desk</title><meta property="og:site_name" content="Triaxis" /></head>
        </main>
      );
    }
    export function start(host) { return mount(host, App); }
  `);

  // The page is deeper than the layout, though the layout's <head> comes later in its markup.
  expect(title()).toBe('Payments');
  expect(head()).toContain('<meta property="og:site_name" content="Triaxis">');

  host.querySelector('button')!.click();
  expect(title()).toBe('Desk');

  for (const app of applications.splice(0)) app.unmount();
  // index.html's own tags are back, and only those.
  expect(head()).toBe('<meta charset="utf-8"> <title>Site <meta name="description" content="The site">');
  host.remove();
});

it('gives a renderer with no document head the winners through its head target', async () => {
  // The module mounts in a runtime of its own whose document has no head, as a native window's
  // renderer does, and hands each list of winning tags to the test.
  const shown: unknown[] = [];
  const host = await mountApp(`
    import {
      createApplicationRuntime,
      mount,
      runWithApplicationRuntime,
      setHeadTarget,
      setScheduler,
    } from '@auwla/runtime/testing';

    function Page(props) {
      return (
        <section>
          <head>
            <title>{'Count ' + props.count}</title>
            <meta name="description" content="Counting" />
          </head>
        </section>
      );
    }

    export function App() {
      let open = true;
      let count = 1;
      return (
        <main>
          <button id="more" onClick={() => count++}>more</button>
          <button id="close" onClick={() => { open = false; }}>close</button>
          {open && <Page count={count} />}
        </main>
      );
    }

    export function start(host, shown) {
      // Everything a document does, except that it has no head. Every node of a native renderer has
      // "elements", as a form's fields are asked for by that name: it must not be taken for a server's view.
      const headless = new Proxy(document, {
        get(target, key) {
          if (key === 'head') return null;
          if (key === 'createDocumentFragment') return () => Object.assign(target.createDocumentFragment(), { elements: [] });
          const value = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const runtime = createApplicationRuntime(undefined, { document: headless });
      return runWithApplicationRuntime(runtime, () => {
        // Each application runtime has its own scheduler: settle writes at once, as the test's does.
        setScheduler((run) => run());
        setHeadTarget({ show: (tags) => shown.push(tags) });
        return mount(host, App);
      });
    }
  `, shown);

  const title = { key: 'title', tag: 'title', attributes: [], text: 'Count 1' };
  const description = {
    key: 'meta:name:description',
    tag: 'meta',
    attributes: [['name', 'description'], ['content', 'Counting']],
    text: '',
  };

  // Setting the target shows the current winners (none yet), then the page's block mounts.
  expect(shown.at(-1)).toEqual([title, description]);
  // The browser's own head is never touched.
  expect(document.title).toBe('Site');

  host.querySelector<HTMLButtonElement>('#more')!.click();
  expect(shown.at(-1)).toEqual([{ ...title, text: 'Count 2' }, description]);

  // With no block left the renderer gets an empty list and goes back to its own default.
  host.querySelector<HTMLButtonElement>('#close')!.click();
  expect(shown.at(-1)).toEqual([]);
  host.remove();
});

it('gives a head target the window menus, combined by label, and runs a chosen item', async () => {
  // As in the test above, the app mounts in a runtime whose document has no head. The test also
  // gets a way to choose a menu item by id, as a native window's renderer does on a click.
  const menus: unknown[] = [];
  const host = await mountApp(`
    import {
      createApplicationRuntime,
      mount,
      runWithApplicationRuntime,
      selectHeadMenuItem,
      setHeadTarget,
      setScheduler,
    } from '@auwla/runtime/testing';

    function Page(props) {
      return (
        <section>
          <head>
            <menu label="File">
              <menuitem label="Clear finished" disabled={props.finished === 0} onSelect={props.onClear} />
            </menu>
            <menu label="View">
              <menuitem label="Zoom in" shortcut="CmdOrCtrl+Plus" onSelect={() => {}} />
            </menu>
          </head>
        </section>
      );
    }

    export function App() {
      let finished = 0;
      let added = 0;
      let open = true;
      return (
        <main>
          <head>
            <title>{'Added ' + added}</title>
            <menu label="File">
              <menuitem label="New task" shortcut="CmdOrCtrl+N" onSelect={() => added++} />
              <menu label="Export">
                <menuitem label="As text" onSelect={() => {}} />
              </menu>
            </menu>
          </head>
          <p id="added">{added}</p>
          <button id="finish" onClick={() => finished++}>finish</button>
          <button id="close" onClick={() => { open = false; }}>close</button>
          {open && <Page finished={finished} onClear={() => { finished = 0; }} />}
        </main>
      );
    }

    export function start(host, menus) {
      const headless = new Proxy(document, {
        get(target, key) {
          if (key === 'head') return null;
          const value = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const runtime = createApplicationRuntime(undefined, { document: headless });
      return runWithApplicationRuntime(runtime, () => {
        setScheduler((run) => run());
        setHeadTarget({ show: () => {}, showMenus: (shown) => menus.push(shown) });
        const app = mount(host, App);
        app.select = (id) => runWithApplicationRuntime(runtime, () => selectHeadMenuItem(id));
        return app;
      });
    }
  `, menus);
  const app = applications.at(-1) as MountedApplication & { select(id: number): boolean };

  type Entry = {
    kind: string;
    id?: number;
    label: string;
    shortcut?: string | null;
    disabled?: boolean;
    entries?: Entry[];
  };
  const last = () => menus.at(-1) as Entry[];
  /** The id the target was given for the item labelled `label`, searched through every menu. */
  const idOf = (label: string): number => {
    const search = (entries: Entry[]): number | undefined => {
      for (const entry of entries) {
        if (entry.kind === 'item' && entry.label === label) return entry.id;
        const found = entry.entries === undefined ? undefined : search(entry.entries);
        if (found !== undefined) return found;
      }
      return undefined;
    };
    const id = search(last());
    if (id === undefined) throw new Error(`No menu item "${label}".`);
    return id;
  };

  // The layout's File menu and the page's File items show as one menu, layout first, with the
  // submenu in its place; the page's View menu follows.
  expect(last()).toEqual([
    {
      kind: 'menu',
      label: 'File',
      entries: [
        { kind: 'item', id: idOf('New task'), label: 'New task', shortcut: 'CmdOrCtrl+N', disabled: false },
        {
          kind: 'menu',
          label: 'Export',
          entries: [{ kind: 'item', id: idOf('As text'), label: 'As text', shortcut: null, disabled: false }],
        },
        { kind: 'item', id: idOf('Clear finished'), label: 'Clear finished', shortcut: null, disabled: true },
      ],
    },
    {
      kind: 'menu',
      label: 'View',
      entries: [{ kind: 'item', id: idOf('Zoom in'), label: 'Zoom in', shortcut: 'CmdOrCtrl+Plus', disabled: false }],
    },
  ]);

  // Choosing an item runs its onSelect, and what it changes shows.
  expect(app.select(idOf('New task'))).toBe(true);
  expect(host.querySelector('#added')!.textContent).toBe('1');

  // A disabled item runs nothing; once a task is finished it is enabled and runs.
  expect(app.select(idOf('Clear finished'))).toBe(false);
  host.querySelector<HTMLButtonElement>('#finish')!.click();
  expect(app.select(idOf('Clear finished'))).toBe(true);

  // An id no menu shows runs nothing.
  expect(app.select(10_000)).toBe(false);

  // The page goes: its items leave the File menu, and its View menu leaves the bar.
  host.querySelector<HTMLButtonElement>('#close')!.click();
  expect(last().map((menu) => menu.label)).toEqual(['File']);
  expect(last()[0]!.entries!.map((entry) => entry.label)).toEqual(['New task', 'Export']);

  // The browser's head never gets a menu.
  expect(document.head.querySelector('menu')).toBeNull();
  host.remove();
});

it('leaves window menus out of a browser\'s head', async () => {
  const host = await mountApp(`
    import { mount } from '@auwla/runtime/testing';
    export function App() {
      return (
        <main>
          <head>
            <title>Menus</title>
            <menu label="File"><menuitem label="New" onSelect={() => {}} /></menu>
          </head>
        </main>
      );
    }
    export function start(host) { return mount(host, App); }
  `);

  expect(title()).toBe('Menus');
  expect(document.head.querySelector('menu, menuitem')).toBeNull();
  host.remove();
});

it('reads the head afresh once every block is gone, as after hot replacement', async () => {
  const app = `
    import { mount } from '@auwla/runtime/testing';
    export function App() { return <main><head><title>Mounted</title></head></main>; }
    export function start(host) { return mount(host, App); }
  `;
  const first = await mountApp(app);
  for (const mounted of applications.splice(0)) mounted.unmount();
  first.remove();
  expect(title()).toBe('Site');

  // The page's own title changes while nothing covers it; the next block sets aside the new one.
  document.head.innerHTML = '<title>Edited</title>';
  const second = await mountApp(app);
  expect(title()).toBe('Mounted');
  for (const mounted of applications.splice(0)) mounted.unmount();
  expect(title()).toBe('Edited');
  second.remove();
});

it('restores original index.html tags encoded in <script type="application/json" data-aw-head-original>', async () => {
  document.head.innerHTML = '<meta charset="utf-8">'
    + '<title data-aw-head>SSR Page</title>'
    + '<script type="application/json" data-aw-head-original>["\\u003ctitle\\u003eOriginal Site\\u003c/title\\u003e"]</script>';
  const host = await mountApp(`
    import { mount } from '@auwla/runtime/testing';
    export function App() { return <main><head><title>Hydrated</title></head></main>; }
    export function start(host) { return mount(host, App); }
  `);
  expect(title()).toBe('Hydrated');
  expect(document.head.querySelector('[data-aw-head-original]')).toBeNull();
  for (const mounted of applications.splice(0)) mounted.unmount();
  expect(title()).toBe('Original Site');
  host.remove();
});

it('gives a server render the tags its views write, with the deepest component winning', async () => {
  const directory = join(import.meta.dirname, '../../../tests/out/head', `server-${sequence++}`);
  mkdirSync(directory, { recursive: true });
  const source = `
    function Page(props) {
      const extra = props.extra;
      return (
        <section>
          <head>
            <title>{'Page ' + props.name}</title>
            {extra && <meta name="robots" content={extra} />}
            {['a', 'b'].map((rel) => <link rel="alternate" href={'/' + rel} />)}
          </head>
          <p>{props.name}</p>
        </section>
      );
    }
    export function App() {
      return (
        <main>
          <head>
            <title>Layout</title>
            <meta name="description" content="A > B &amp; C" />
            <menu label="File"><menuitem label="New" onSelect={() => {}} /></menu>
          </head>
          <Page name="One" extra="noindex" />
        </main>
      );
    }
  `;
  const server = compileModules({ './App.tsx': source }, { ...OPTIONS, routedEnvironment: 'server' })['./App.tsx']!;
  expect(server).toContain('cloneView');
  writeFileSync(join(directory, 'App.tsx'), server);
  const module = await import(pathToFileURL(join(directory, 'App.tsx')).href);

  const { render } = await import('@auwla/server');
  const result = await render(module.App);
  expect(result.head).toEqual([
    { key: 'title', html: '<title data-aw-head>Page One</title>' },
    { key: 'meta:name:description', html: '<meta name="description" content="A > B &amp; C" data-aw-head>' },
    { key: 'meta:name:robots', html: '<meta name="robots" content="noindex" data-aw-head>' },
    { key: null, html: '<link rel="alternate" href="/a" data-aw-head>' },
    { key: null, html: '<link rel="alternate" href="/b" data-aw-head>' },
  ]);
  expect(result.html).not.toContain('<title');
  // The layout's window menu is no head tag: the server writes it nowhere.
  expect(result.html).not.toContain('<menu');
});

it('leaves a module with no <head> as it was', () => {
  const source = `export function App() { return <header><h1>Hi</h1></header>; }`;
  expect(compileModules({ './App.tsx': source }, OPTIONS)['./App.tsx']).not.toContain('headValue');
});

it('takes headValue from the build\'s runtime module, like every other runtime call', () => {
  const source = `export function App() { return <main><head><title>"Hi"</title></head></main>; }`;

  // A renderer with its own runtime entry (the Lynx experiment's) must not get a second runtime.
  const custom = compileModules({ './App.tsx': source }, { ...OPTIONS, runtimePath: './native-runtime' })['./App.tsx']!;
  expect(custom).toContain('import { headValue as $headValue } from "./native-runtime";');
  expect(custom).not.toContain('"@auwla/runtime"');

  // With no runtime path the build uses the default runtime, as before.
  const standard = compileModules({ './App.tsx': source }, { entries: ['./App.tsx'] })['./App.tsx']!;
  expect(standard).toContain('import { headValue as $headValue } from "@auwla/runtime";');
});

for (const [name, markup, what, fix] of [
  ['an element that is not a head tag', '<head><div>x</div></head>', '<head> holds a <div> (./App.tsx:1:44)',
    'Fix: Move the <div> into the page\'s markup. If you meant the page\'s header, write <header>.'],
  ['two titles', '<head><title>A</title><title>B</title></head>', 'This <head> has a second <title> (./App.tsx:1:60)',
    'Fix: Keep one <title>, and put both parts in it.'],
  ['an attribute', '<head lang="en"><title>A</title></head>', '<head> has an attribute (./App.tsx:1:44)',
    'Fix: Remove the attribute. Put attributes on the <title>, <meta> or <link> tags inside instead.'],
  ['text', '<head>hello</head>', '<head> holds the text "hello" (./App.tsx:1:44)',
    'Fix: Put the text inside a <title>, or move it into the page\'s markup.'],
  ['a menu with no label', '<head><menu><menuitem label="New" /></menu></head>', '<menu> has no label (./App.tsx:1:44)',
    'Fix: Add a label: <menu label="…">.'],
  ['a menu item with no label', '<head><menu label="File"><menuitem /></menu></head>', '<menuitem> has no label (./App.tsx:1:63)',
    'Fix: Add a label: <menuitem label="…">.'],
  ['a menu holding another element', '<head><menu label="File"><button>New</button></menu></head>',
    '<menu> holds a <button> (./App.tsx:1:63)',
    'Fix: Use <menuitem label="…"> for an item and <menu label="…"> for a submenu.'],
  ['a menu item with content', '<head><menu label="File"><menuitem label="New">New</menuitem></menu></head>',
    '<menuitem> has content (./App.tsx:1:85)',
    'Fix: Put the words in its label, and close the tag: <menuitem label="…" />.'],
] as const) {
  it(`stops a <head> with ${name}`, () => {
    const source = `export function App() { return <main>${markup}</main>; }`;
    expect(() => compileModules({ './App.tsx': source }, OPTIONS)).toThrow(`auwla: ${what}`);
    expect(() => compileModules({ './App.tsx': source }, OPTIONS)).toThrow(fix);
  });
}
