/**
 * A browser adopting the compiler's server HTML (`wiki/compiler/delivery.md`, "Adopting existing
 * nodes"): the client render takes the server's nodes and leaves the page as a client render would.
 */
import { afterEach, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import '@auwla/runtime/hydrate';
import { HydrationMismatchError, mount, setScheduler, type MountedApplication } from '@auwla/runtime';
import { render, renderToString } from '@auwla/server';
import { compileModules } from '../../src';

let mounted: MountedApplication | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  document.body.replaceChildren();
});

/** Each export of a browser build loaded here, and the same export of the server's build. */
const servers = new Map<unknown, unknown>();

/** The server's build of a component `load` returned, for the server's side of a test. */
function serverOf(component: unknown): never {
  return servers.get(component) as never;
}

/**
 * Compiles the case as an application does, for the browser and for the server
 * (`routedEnvironment: 'server'`), and loads both. Returns the browser's build; `serverOf` gives
 * the server's.
 */
async function load(name: string, source: string): Promise<Record<string, unknown>> {
  const directory = join(import.meta.dirname, '..', 'out', `adopt-${name}`);
  mkdirSync(directory, { recursive: true });
  const loaded = async (environment: 'client' | 'server') => {
    const file = join(directory, `App.${environment}.js`);
    writeFileSync(file, compileModules({ './App.tsx': source }, { routedEnvironment: environment })['./App.tsx']!);
    return import(pathToFileURL(file).href) as Promise<Record<string, unknown>>;
  };
  const browser = await loaded('client');
  const server = await loaded('server');
  for (const [key, value] of Object.entries(browser)) servers.set(value, server[key]);
  return browser;
}

/** Server HTML in `#root`, then a mount over it. Returns the nodes the server made, by selector. */
function serve(App: unknown, selectors: readonly string[]): { host: HTMLElement; before: Element[]; html: string } {
  const html = renderToString(serverOf(App), { markers: true });
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = html;
  document.body.append(host);
  const before = selectors.map((selector) => host.querySelector(selector)!);
  setScheduler((run) => run());
  mounted = mount('root', App as never);
  return { host, before, html };
}

it('renders and adopts the same input inside a scroll policy and its route', async () => {
  const { App } = await load('scroll-policy', `
    import { ScrollRestoration } from '@auwla/router';
    export function App() {
      return <main><ScrollRestoration policy="top">
        <section route="/"><input value="initial" /></section>
      </ScrollRestoration></main>;
    }
  `);
  expect(renderToString(serverOf(App))).toContain('<input');
  const { host, before } = serve(App, ['section', 'input']);
  expect(before[1]).toBeInstanceOf(HTMLInputElement);
  expect(before[0]).toBe(host.querySelector('section')!);
  expect(before[1]).toBe(host.querySelector('input')!);
});

it('holds back a server-rendered form until its submit handler is attached', async () => {
  const { App } = await load('submit-readiness', `
    import { $forms } from '@auwla/data';

    function ForwardedForm(props) {
      return <form {...props}><button type="submit">Forwarded</button></form>;
    }

    export function App() {
      const form = $forms(fields => fields.get('name'));

      return <main>
        <form id="client" method="post" onSubmit={form.submit}>
          <input name="name" value="Ama" />
          <button type="submit" disabled={form.pending}>Send</button>
        </form>
        <ForwardedForm id="forwarded" method="post" onSubmit={form.submit} />
        <form id="native" onSubmit={form.submit} action="/submit" method="post" />
        <form id="unmanaged" method="post" />
        <form id="plain" onSubmit={form.submit} />
        <output>{form.result}</output>
      </main>;
    }
  `);
  const html = renderToString(serverOf(App), { markers: true });
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = html;
  document.body.append(host);

  const client = host.querySelector<HTMLFormElement>('#client')!;
  const forwarded = host.querySelector<HTMLFormElement>('#forwarded')!;
  const methods = () => Object.fromEntries(
    [...host.querySelectorAll('form')].map(form => [form.id, form.getAttribute('method')]),
  );

  // Outside a dialog, submitting one of these does nothing; typing into it works.
  expect(methods()).toEqual({
    client: 'dialog', forwarded: 'dialog', native: 'post', unmanaged: 'post', plain: 'dialog',
  });
  // HTML nothing will adopt keeps the form as it was written.
  expect(renderToString(serverOf(App))).not.toContain('dialog');
  client.querySelector('input')!.value = 'Typed before the program';

  const errors: unknown[] = [];
  setScheduler(run => run());
  mounted = mount('root', App as never, { onHydrateError: error => errors.push(error) });

  expect(errors).toEqual([]);
  expect(host.querySelector('#client')).toBe(client);
  expect(host.querySelector('#forwarded')).toBe(forwarded);
  expect(methods()).toEqual({
    client: 'post', forwarded: 'post', native: 'post', unmanaged: 'post', plain: null,
  });

  const submit = new SubmitEvent('submit', { bubbles: true, cancelable: true });
  client.dispatchEvent(submit);
  expect(submit.defaultPrevented).toBe(true);
  await new Promise(resolve => setImmediate(resolve));
  expect(host.querySelector('output')!.textContent).toBe('Typed before the program');
});

/** Mounts over the server's HTML, collecting what adoption reports; `parsed` sees the HTML first. */
function adopt(App: unknown, parsed?: (host: HTMLElement) => void): { host: HTMLElement; errors: unknown[] } {
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = renderToString(serverOf(App), { markers: true });
  document.body.append(host);
  parsed?.(host);
  const errors: unknown[] = [];
  setScheduler((run) => run());
  mounted = mount('root', App as never, { onHydrateError: (error) => errors.push(error) });
  return { host, errors };
}

it('takes a table the parser gave a tbody, and leaves the rows where the program put them', async () => {
  // The program builds `<table><tr>`; parsed, its HTML is `<table><tbody><tr>` (2026-12-11).
  const { App } = await load('implied-tbody', `export function App() {
    let n = 1;
    return <main><table><tr><td>{n}</td></tr><tr><td>b</td></tr></table><button onClick={() => n++}>+</button></main>;
  }`);
  let cell: Element | null = null;
  const { host, errors } = adopt(App, (parsed) => {
    expect(parsed.querySelector('tbody')).not.toBeNull();
    cell = parsed.querySelector('td');
  });
  expect(errors).toEqual([]);
  // The server's cell is the program's, in the tree the program built.
  expect(host.querySelector('td')).toBe(cell);
  expect(host.querySelector('tbody')).toBeNull();
  expect(host.querySelector('table')!.firstElementChild!.tagName).toBe('TR');
  expect(host.querySelectorAll('tr').length).toBe(2);
  host.querySelector('button')!.click();
  expect(host.querySelector('td')!.textContent).toBe('2');
});

it("takes a list's first row from the tbody the parser put around it, with what was typed in it", async () => {
  // The rows' numbers are comments: the first stays in the `<table>`, and its row goes into the
  // `<tbody>` the parser opens, so the number's next node is the `<tbody>`. The row was made again,
  // and what was typed in it was lost (a review of `04f084af`).
  const { App } = await load('implied-tbody-rows', `export function App() {
    let rows = [1, 2];
    return <main><table>{rows.map((row) => <tr><td>{row}</td><td><input /></td></tr>)}</table><button onClick={() => rows.push(3)}>+</button></main>;
  }`);
  let input: HTMLInputElement | null = null;
  const { host, errors } = adopt(App, (parsed) => {
    expect(parsed.querySelector('tbody')).not.toBeNull();
    input = parsed.querySelector('input');
    input!.value = 'Typed before hydration';
  });
  expect(errors).toEqual([]);
  expect(host.querySelector('input')).toBe(input);
  expect(host.querySelector('input')!.value).toBe('Typed before hydration');
  // The rows are where the program puts them: straight in the table.
  expect(host.querySelector('tbody')).toBeNull();
  expect(host.querySelector('table')!.firstElementChild!.tagName).toBe('TR');
  host.querySelector('button')!.click();
  expect([...host.querySelectorAll('tr')].map((row) => row.firstElementChild!.textContent)).toEqual(['1', '2', '3']);
});

it('keeps a static row after the rows of a list, and what was typed in it', async () => {
  // The `<tbody>` the parser opens at the first row holds the static row after the list too.
  // Adoption took that `<tbody>` as the first row's node and dropped it, static row and all, so the
  // table's template made the row again: what was typed in it was lost (a review of `fb3e5f2d`).
  const { App } = await load('implied-tbody-static-after', `export function App() {
    let rows = [1, 2];
    return <main><table>{rows.map((row) => <tr><td>{row}</td></tr>)}<tr><td><input value="3" /></td></tr></table><button onClick={() => rows.push(3)}>+</button></main>;
  }`);
  let input: HTMLInputElement | null = null;
  let first: Element | null = null;
  const { host, errors } = adopt(App, (parsed) => {
    expect(parsed.querySelectorAll('tbody')).toHaveLength(1);
    first = parsed.querySelector('tr');
    input = parsed.querySelector('input');
    input!.value = 'Typed before hydration';
  });
  expect(errors).toEqual([]);
  expect(host.querySelector('tr')).toBe(first);
  expect(host.querySelector('input')).toBe(input);
  expect(host.querySelector('input')!.value).toBe('Typed before hydration');
  expect(host.querySelector('tbody')).toBeNull();
  host.querySelector('button')!.click();
  expect([...host.querySelectorAll('tr')].map((row) => row.firstElementChild!.textContent)).toEqual(['1', '2', '3', '']);
});

it('takes a tbody the program made, which the parser cannot tell from one it adds', async () => {
  // `<!--[N--><tbody><tr>` and `<!--[N--><tr>` parse to the same tree, so the server marks a made
  // `<tbody>` (`<!--[N^-->`): unmarked, the browser takes the row inside for creation N.
  const { App } = await load('made-tbody', `export function App() {
    let shown = true;
    return <main><table>{shown && <tbody><tr><td><input /></td></tr></tbody>}<tr><td>after</td></tr></table><button onClick={() => shown = !shown}>toggle</button></main>;
  }`);
  let body: Element | null = null;
  let input: HTMLInputElement | null = null;
  const { host, errors } = adopt(App, (parsed) => {
    body = parsed.querySelector('tbody');
    input = parsed.querySelector('input');
    input!.value = 'Typed before hydration';
  });
  expect(errors).toEqual([]);
  expect(host.querySelector('tbody')).toBe(body);
  expect(host.querySelector('input')!.value).toBe('Typed before hydration');
  expect(host.querySelector('table')!.lastElementChild!.textContent).toBe('after');
  host.querySelector('button')!.click();
  expect(host.querySelector('tbody')).toBeNull();
  expect(host.querySelectorAll('tr')).toHaveLength(1);
});

it("takes a list's first column from the colgroup the parser put around it", async () => {
  const { App } = await load('implied-colgroup-cols', `export function App() {
    let widths = ['10', '20'];
    return <main><table>{widths.map((width) => <col width={width} />)}<tr><td>a</td></tr></table><button onClick={() => widths.push('30')}>+</button></main>;
  }`);
  let first: Element | null = null;
  const { host, errors } = adopt(App, (parsed) => {
    // A browser's parser keeps the first number in the table and opens a `<colgroup>` at the
    // first `<col>`; the later numbers and columns go into it. This test DOM puts the columns
    // before the table instead, so the table is made here as a browser makes it.
    const table = parsed.querySelector('table')!;
    const [one, two] = [...parsed.querySelectorAll('col')];
    const numbers = [...table.childNodes].filter((node) => node.nodeType === 8);
    expect(numbers).toHaveLength(2);
    const group = document.createElement('colgroup');
    numbers[0]!.after(group);
    group.append(one!, numbers[1]!, two!);
    first = one!;
  });
  expect(errors).toEqual([]);
  expect(host.querySelector('col')).toBe(first);
  expect(host.querySelector('colgroup')).toBeNull();
  host.querySelector('button')!.click();
  expect([...host.querySelectorAll('col')].map((col) => col.getAttribute('width'))).toEqual(['10', '20', '30']);
});

it("takes a component's roots when one is an empty text", async () => {
  // A list at the roots writes its rows before an empty text, which HTML cannot hold: the server
  // numbers it `<!--[N.0/-->`, and the other roots were reported as not created (2026-12-11).
  const { App } = await load('empty-text-root', `
    function Roots({ items }) { return <>{items.map((item) => <b>{item}</b>)}<p>mid</p></>; }
    export function App() {
      let items = ['x'];
      return <main><section><Roots items={items} /></section><button onClick={() => items.push('y')}>+</button></main>;
    }`);
  const { host, errors } = adopt(App);
  expect(errors).toEqual([]);
  expect(host.querySelector('section')!.textContent).toBe('xmid');
  host.querySelector('button')!.click();
  expect(host.querySelector('section')!.textContent).toBe('xymid');
});

it("takes a component's roots when one is a region, whose placeholder the server never wrote", async () => {
  // The region inserts before its placeholder comment and removes it, so no `<!--[N.0-->` is sent.
  const { App } = await load('region-root', `
    function Inner({ count }) { return <>{count > 1 && <i>deep</i>}<u>{count}</u></>; }
    export function App() {
      let count = 1;
      return <main><section><Inner count={count} /></section><button onClick={() => count++}>+</button></main>;
    }`);
  let shown: Element | null = null;
  const { host, errors } = adopt(App, (parsed) => {
    shown = parsed.querySelector('u');
  });
  expect(errors).toEqual([]);
  expect(host.querySelector('u')).toBe(shown);
  host.querySelector('button')!.click();
  expect(host.querySelector('section')!.textContent).toBe('deep2');
});

it("takes a Transition's element, which the runtime's own program writes as a view on the server", async () => {
  // `Transition` cloned the browser's template by hand, which a server's document refuses: it now
  // clones a view there, numbered as the browser's clone (2026-12-11).
  const { App } = await load('transition', `
    import { Transition } from '@auwla/runtime/transition';
    export function App() {
      let count = 1;
      return <main><Transition name="page" class="shell"><p>{count}</p></Transition><i>after</i><button onClick={() => count++}>+</button></main>;
    }`);
  let shell: Element | null = null;
  let paragraph: Element | null = null;
  const { host, errors } = adopt(App, (parsed) => {
    shell = parsed.querySelector('div.shell');
    paragraph = parsed.querySelector('p');
  });
  expect(errors).toEqual([]);
  expect(host.querySelector('div.shell')).toBe(shell);
  expect(host.querySelector('p')).toBe(paragraph);
  expect(host.querySelector('main')!.textContent).toBe('1after+');
  host.querySelector('button')!.click();
  expect(host.querySelector('p')!.textContent).toBe('2');
});

it('takes the element of a tag chosen at run time, and what follows it', async () => {
  // A string tag is cloned as a one-element template in the browser and a view on the server,
  // one creation each (`runtime/src/components.ts`, `hostProgram`; 2026-12-11).
  const { App } = await load('string-tag', `
    export function App() {
      let count = 1;
      const Tag = count > 0 ? 'section' : 'div';
      return <main><Tag class={'n' + count}>{count}<b>in</b></Tag><i>{count}</i><button onClick={() => count++}>+</button></main>;
    }`);
  let section: Element | null = null;
  let after: Element | null = null;
  const { host, errors } = adopt(App, (parsed) => {
    section = parsed.querySelector('section');
    after = parsed.querySelector('i');
  });
  expect(errors).toEqual([]);
  expect(host.querySelector('section')).toBe(section);
  expect(host.querySelector('i')).toBe(after);
  expect(host.querySelector('section')!.outerHTML.replace(/<!--.*?-->/g, '')).toBe('<section class="n1">1<b>in</b></section>');
  host.querySelector('button')!.click();
  expect(host.querySelector('section')!.className).toBe('n2');
  expect(host.querySelector('main')!.textContent).toBe('2in2+');
});

it('moves adopted component rows and delivers fresh props to their local listeners', async () => {
  const { App } = await load('keyed-listener', `
    function Cell({ text }) {
      function select(event) { event.currentTarget.title = text; }
      return <li onClick={select}>{text}</li>;
    }
    export function App() {
      let items = [{ id: 1, text: 'first' }, { id: 2, text: 'second' }];
      return <main>
        <button onClick={() => items = [items[1], { id: 1, text: 'changed' }]}>Move</button>
        <ul>{items.map(item => <Cell key={item.id} text={item.text} />)}</ul>
      </main>;
    }
  `);
  const { host, before } = serve(App, ['li:first-child', 'li:last-child']);
  expect(before[0]?.textContent).toBe('first');
  expect(before[1]?.textContent).toBe('second');
  host.querySelector('button')!.click();
  const rows = host.querySelectorAll('li');
  expect(before[1]).toBe(rows[0]!);
  expect(before[0]).toBe(rows[1]!);
  rows[1]!.click();
  expect(rows[1]!.title).toBe('changed');
});

it('takes the server nodes of a page with text, a branch, a component and rows, and stays live', async () => {
  const { App } = await load('mixed', `
    function Card(props) { return <b>{props.label}</b>; }
    export function App() {
      let n = 1;
      let rows = [{ id: 1, t: 'a' }, { id: 2, t: 'b' }];
      return <main><p>count {n}</p>{n > 0 ? <i>yes</i> : 'no'}<Card label={'x' + n} />
        <ul>{rows.map((r) => <li key={r.id}>{r.t}</li>)}</ul>
        <button onClick={() => { n++; rows = [...rows, { id: n + 1, t: 'c' }]; }}>+</button></main>;
    }`);
  const { host, before, html } = serve(App, ['main', 'p', 'i', 'b', 'li', 'button']);
  expect(html).toContain('<!--[');
  const after = ['main', 'p', 'i', 'b', 'li', 'button'].map((selector) => host.querySelector(selector));
  after.forEach((node, index) => expect(node).toBe(before[index]!));
  expect(host.textContent).toBe('count 1yesx1ab+');

  host.querySelector('button')!.click();
  expect(host.textContent).toBe('count 2yesx2abc+');
  expect(host.querySelector('main') === before[0]).toBe(true);
});

// The server builds the pending branch, then the loaded one once its data settles; the browser,
// given the data, builds the loaded one at once. Each region numbers its own content, so the
// numbers still agree: the loaded branch and everything after it are taken, and nothing mismatches.
it("takes a branch the server built after its data settled, and what follows it", async () => {
  const { App } = await load('settled', `
    import { $fetch } from '@auwla/data';
    export function App() {
      const user = $fetch('/api/user');
      let n = 1;
      return <main>
        {user.pending ? <span>wait</span> : <em>{user.name}</em>}
        <ul>{[1, 2].map((k) => <li key={k}>{k}</li>)}</ul>
        <p>after {n}</p><button onClick={() => n++}>+</button>
      </main>;
    }`);
  const fetch = (() => Promise.resolve(new Response(JSON.stringify({ name: 'Ada' }), {
    headers: { 'content-type': 'application/json' },
  }))) as unknown as typeof globalThis.fetch;
  const result = await render(serverOf(App), { mode: 'resolve', fetch, markers: true });
  expect(result.html).toContain('Ada');
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = result.html;
  document.body.append(host);
  const script = document.createElement('div');
  script.innerHTML = result.scriptTag;
  document.body.append(script.firstElementChild!);
  const selectors = ['main', 'em', 'li', 'p', 'button'];
  const before = selectors.map((selector) => host.querySelector(selector));

  const errors: unknown[] = [];
  setScheduler((run) => run());
  mounted = mount('root', App as never, { onHydrateError: (error) => { errors.push(error); } });
  expect(errors).toEqual([]);
  selectors.forEach((selector, index) => expect(host.querySelector(selector) === before[index]).toBe(true));
  expect(host.textContent).toBe('Ada12after 1+');
  host.querySelector('button')!.click();
  expect(host.textContent).toBe('Ada12after 2+');
});

// A root whose content starts with a value slot opens with that slot's anchors, before the first
// numbered node. Before 2026-11-18 such a root was taken for the old compiler's HTML and mounted
// again from nothing, so a request that failed on the server was made again and showed pending.
it('takes a root that starts with a Group, and keeps the error a server request ended in', async () => {
  const { App } = await load('group-error', `
    import { $fetch, Group } from '@auwla/data';
    function Loading() { return <p class="loading">Loading</p>; }
    function Failed({ retry }) { return <p class="failed">failed<button onClick={retry}>Retry</button></p>; }
    export function App() {
      const user = $fetch('/api/broken');
      return <Group pending={Loading} error={Failed}><h1>{user.name}</h1></Group>;
    }`);
  const fetch = (() => Promise.resolve(new Response(JSON.stringify({ message: 'down' }), {
    status: 500, headers: { 'content-type': 'application/json' },
  }))) as unknown as typeof globalThis.fetch;
  const result = await render(serverOf(App), { mode: 'resolve', fetch, markers: true });
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = result.html;
  document.body.append(host);
  const script = document.createElement('div');
  script.innerHTML = result.scriptTag;
  document.body.append(script.firstElementChild!);
  const before = host.querySelector('.failed');
  expect(before).not.toBeNull();

  const requests: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL) => {
    requests.push(String(input));
    return new Promise<Response>(() => {});
  }) as typeof globalThis.fetch;
  const errors: unknown[] = [];
  setScheduler((run) => run());
  mounted = mount('root', App as never, { onHydrateError: (error) => { errors.push(error); } });
  await Promise.resolve();
  globalThis.fetch = original;
  expect(errors).toEqual([]);
  expect(requests).toEqual([]);
  expect(host.querySelector('.failed') === before).toBe(true);
  expect(host.querySelector('.loading')).toBeNull();
});

// The button reads a source in its handler, so it is a value in the section's text slot. Once the
// button is pooled, that slot's opening comment is left before `<ul>`. Before 2026-11-18 the
// section was refused for it and the root mounted again from nothing.
it("takes an element that follows a value slot's opening comment", async () => {
  const { App } = await load('slot-comment', `
    import { $fetch, $track } from '@auwla/data';
    export function App() {
      const items = $fetch('/api/items');
      return <section>
        <button onClick={() => $track(items).refresh()}>refresh</button>
        <ul>{items.map((item) => <li key={item.id}>{item.label}</li>)}</ul>
      </section>;
    }`);
  const fetch = (() => Promise.resolve(new Response(JSON.stringify([{ id: 1, label: 'one' }]), {
    headers: { 'content-type': 'application/json' },
  }))) as unknown as typeof globalThis.fetch;
  const result = await render(serverOf(App), { mode: 'resolve', fetch, markers: true });
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = result.html;
  document.body.append(host);
  const script = document.createElement('div');
  script.innerHTML = result.scriptTag;
  document.body.append(script.firstElementChild!);
  const selectors = ['section', 'button', 'ul', 'li'];
  const before = selectors.map((selector) => host.querySelector(selector));

  const errors: unknown[] = [];
  setScheduler((run) => run());
  mounted = mount('root', App as never, { onHydrateError: (error) => { errors.push(error); } });
  expect(errors).toEqual([]);
  selectors.forEach((selector, index) => expect(host.querySelector(selector) === before[index]).toBe(true));
  expect(host.textContent).toBe('refreshone');
});

it('reports server nodes it could not use, and nothing for a page that agrees', async () => {
  const { App } = await load('report', `
    export function App() {
      return <main><h1>Title</h1><p>body</p><img src="a.png" /></main>;
    }`);
  const html = renderToString(serverOf(App), { markers: true });
  for (const [served, reported] of [
    [html, false],
    [html.replace('<h1>', '<h3>').replace('</h1>', '</h3>'), true],
    [html.replace(/<img[^>]*>/, ''), true],
    // Changed after the server sent it (an extension, a proxy): an element no creation made.
    [html.replace('body', 'body<b>extra</b>'), true],
  ] as const) {
    const host = document.createElement('div');
    host.id = 'root';
    host.innerHTML = served;
    document.body.append(host);
    const errors: unknown[] = [];
    setScheduler((run) => run());
    mounted = mount('root', App as never, { onHydrateError: (error) => { errors.push(error); } });
    expect(errors.length > 0).toBe(reported);
    if (reported) expect(errors[0]).toBeInstanceOf(HydrationMismatchError);
    expect(host.querySelector('h1')!.textContent).toBe('Title');
    expect(host.querySelector('img')).not.toBeNull();
    expect(host.querySelector('b')).toBeNull();
    mounted.unmount();
    mounted = undefined;
    document.body.replaceChildren();
  }
});

it('leaves the content an innerHTML property wrote on the server, and writes it where it differs', async () => {
  const { App } = await load('inner-html-kept', `
    export function App() {
      let markup = '<details><summary>More</summary>Text</details>';
      const spread = { innerHTML: '<i>spread</i>' };
      return <main>
        <div id="same" innerHTML={markup} />
        <div id="spread" {...spread} />
        <div id="other" innerHTML={'<b>ours</b>'} />
        <div id="empty" />
        <button onClick={() => { markup = '<em>new</em>'; }}>change</button>
      </main>;
    }
  `);
  let details: HTMLDetailsElement | null = null;
  let italic: Element | null = null;
  const { host, errors } = adopt(App, (parsed) => {
    details = parsed.querySelector('details');
    italic = parsed.querySelector('i');
    // Something else changed these before the program loaded.
    parsed.querySelector('#empty')!.innerHTML = '<b>theirs</b> too';
    parsed.querySelector('#other')!.innerHTML = '<b>theirs</b>';
  });
  expect(errors).toEqual([]);
  expect(host.querySelector('details')).toBe(details);
  expect(host.querySelector('#spread i')).toBe(italic);
  expect(host.querySelector('#other')!.innerHTML).toBe('<b>ours</b>');
  expect(host.querySelector('#empty')!.childNodes.length).toBe(0);
  host.querySelector('button')!.click();
  expect(host.querySelector('#same')!.innerHTML).toBe('<em>new</em>');
});

it('knows the quotes and signs that Markdown renderers escape in an innerHTML', async () => {
  const article = '<p title="a &quot;b&quot;">say &quot;hi&quot;, it&#39;s &#x3C;b> &#x26; &lt;i&gt;</p><pre><code>let a = &quot;1&quot;;</code></pre>';
  const { App } = await load('inner-html-escaped', `
    export function App() {
      const html = ${JSON.stringify(article)};
      return <main><article innerHTML={html} /></main>;
    }
  `);
  let paragraph: Element | null = null;
  const { host, errors } = adopt(App, (parsed) => {
    paragraph = parsed.querySelector('p');
  });
  expect(errors).toEqual([]);
  expect(host.querySelector('p') === paragraph).toBe(true);
  expect(paragraph!.textContent).toBe('say "hi", it\'s <b> & <i>');
});

// The elements `innerHTML` wrote on the server are no creation's, and are not a mismatch.
it('reports nothing for what an innerHTML property wrote', async () => {
  const { App } = await load('inner-html', `
    export function App() {
      const markup = '<em>rich</em> text';
      return <main><div innerHTML={markup} /></main>;
    }`);
  const html = renderToString(serverOf(App), { markers: true });
  expect(html).toContain('<em>rich</em>');
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = html;
  document.body.append(host);
  const errors: unknown[] = [];
  setScheduler((run) => run());
  mounted = mount('root', App as never, { onHydrateError: (error) => { errors.push(error); } });
  expect(errors).toEqual([]);
  expect(host.querySelector('div')!.innerHTML).toBe('<em>rich</em> text');
});

it('makes new nodes where the server built something else', async () => {
  const { App } = await load('mismatch', `
    export function App() {
      let n = 1;
      return <main><p>{n}</p><button onClick={() => n++}>+</button></main>;
    }`);
  const html = renderToString(serverOf(App), { markers: true });
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = html.replace('<p>', '<section>').replace('</p>', '</section>');
  document.body.append(host);
  setScheduler((run) => run());
  mounted = mount('root', App as never);
  expect(host.innerHTML).not.toContain('section');
  expect(host.textContent).toBe('1+');
  host.querySelector('button')!.click();
  expect(host.textContent).toBe('2+');
});

// Typed before the program ran: the first render would write `name`'s initial value over it.
it('keeps what the user typed and ticked before adoption, and its handlers hear it', async () => {
  const { App } = await load('typing', `
    export function App() {
      let name = 'Ada';
      let note = '';
      let agreed = false;
      return <main>
        <input id="name" value={name} onInput={(event) => { name = event.target.value; }} />
        <textarea id="note" onInput={(event) => { note = event.target.value; }}></textarea>
        <input id="agree" type="checkbox" checked={agreed} onChange={(event) => { agreed = event.target.checked; }} />
        <p>{name}|{note}|{agreed ? 'yes' : 'no'}</p>
      </main>;
    }`);
  const html = renderToString(serverOf(App), { markers: true });
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = html;
  document.body.append(host);
  const name = host.querySelector<HTMLInputElement>('#name')!;
  const note = host.querySelector<HTMLTextAreaElement>('#note')!;
  const agree = host.querySelector<HTMLInputElement>('#agree')!;
  name.value = 'Grace';
  note.value = 'hello';
  agree.checked = true;
  setScheduler((run) => run());
  mounted = mount('root', App as never);
  expect(host.querySelector('#name') === name).toBe(true);
  expect(name.value).toBe('Grace');
  expect(note.value).toBe('hello');
  expect(agree.checked).toBe(true);
  expect(host.querySelector('p')!.textContent).toBe('Grace|hello|yes');
});

it('leaves an untouched select alone, and keeps a changed one', async () => {
  const { App } = await load('select', `
    export function App() {
      let size = 's';
      let changes = 0;
      return <main>
        <select id="plain" onChange={() => { changes++; }}><option>a</option><option>b</option></select>
        <select id="size" value={size} onChange={(event) => { size = event.target.value; }}>
          <option value="s">s</option><option value="m">m</option>
        </select>
        <p>{size}:{changes}</p>
      </main>;
    }`);
  const html = renderToString(serverOf(App), { markers: true });
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = html;
  document.body.append(host);
  host.querySelector<HTMLSelectElement>('#size')!.value = 'm';
  setScheduler((run) => run());
  mounted = mount('root', App as never);
  expect(host.querySelector('p')!.textContent).toBe('m:0');
});

it('adopts a server-rendered recursive leaf tree component in both text and view tiers without mismatch', async () => {
  const { App } = await load('recursive-tree', `
    interface TreeNode { id: number; label: string; children: TreeNode[]; }
    function TreeItem({ node }: { node: TreeNode }) {
      return (
        <li data-id={node.id} class={node.children.length === 0 ? 'leaf' : 'container'}>
          <span>{node.label}</span>
          {node.children.length > 0 && <ul>{node.children.map((n) => <TreeItem key={n.id} node={n} />)}</ul>}
        </li>
      );
    }
    export function App() {
      let nodes: TreeNode[] = [
        { id: 1, label: 'root', children: [{ id: 2, label: 'a', children: [] }, { id: 3, label: 'b', children: [] }] },
        { id: 4, label: 'end', children: [] },
      ];
      return (
        <main>
          <ul class="tree">{nodes.map((n) => <TreeItem key={n.id} node={n} />)}</ul>
          <button id="rev" onClick={() => { nodes = [...nodes].reverse(); }}>rev</button>
        </main>
      );
    }
  `);
  for (const text of [true, false]) {
    const result = await render(serverOf(App), { mode: 'resolve', markers: true, text });
    const host = document.createElement('div');
    host.id = 'root';
    host.innerHTML = result.html;
    document.body.append(host);
    const before = ['li[data-id="1"]', 'li[data-id="2"]', 'li[data-id="3"]', 'li[data-id="4"]']
      .map((sel) => host.querySelector(sel)!) as [Element, Element, Element, Element];
    const errors: unknown[] = [];
    setScheduler((run) => run());
    mounted = mount('root', App as never, { onHydrateError: (error) => { errors.push(error); } });
    expect(errors).toEqual([]);
    expect(host.querySelector('li[data-id="1"]')).toBe(before[0]);
    expect(host.querySelector('li[data-id="2"]')).toBe(before[1]);
    expect(host.querySelector('li[data-id="3"]')).toBe(before[2]);
    expect(host.querySelector('li[data-id="4"]')).toBe(before[3]);
    host.querySelector('#rev')!.dispatchEvent(new Event('click'));
    const top = host.querySelectorAll('ul.tree > li');
    expect(top[0]).toBe(before[3]);
    expect(top[1]).toBe(before[0]);
    mounted.unmount();
    mounted = undefined;
    host.remove();
  }
});

it('leaves content between a header and a footer where it is: a component, a branch, rows and a second slot', async () => {
  const { App } = await load('middle-in-place', `
    function Page({ children }) { return <section>{children}<p>end</p></section>; }
    export function App() {
      let n = 1;
      let open = true;
      let rows = ['a', 'b'];
      return <div class="site">
        <header>top</header>
        {open ? <em>{n}</em> : null}{n > 5 ? <s>many</s> : null}
        <Page><h1>Title {n}</h1></Page>
        <ul><li>first</li>{rows.map((row) => <li key={row}>{row}</li>)}<li>last</li></ul>
        <footer>
          <button id="more" onClick={() => { n++; }}>+</button>
          <button id="close" onClick={() => { open = false; rows = ['b', 'c']; }}>x</button>
        </footer>
      </div>;
    }
  `);
  const moved: string[] = [];
  const { removeChild, insertBefore, appendChild } = Node.prototype;
  const note = (node: Node) => {
    if (node.nodeType === 1 && node.isConnected) moved.push((node as Element).localName);
  };
  let result: ReturnType<typeof adopt>;
  let before: Element[] = [];
  try {
    result = adopt(App, (parsed) => {
      before = [...parsed.querySelectorAll('*')];
      Node.prototype.removeChild = function (child) { note(child); return removeChild.call(this, child) as never; };
      Node.prototype.insertBefore = function (child, next) { note(child); return insertBefore.call(this, child, next) as never; };
      Node.prototype.appendChild = function (child) { note(child); return appendChild.call(this, child) as never; };
    });
  } finally {
    Object.assign(Node.prototype, { removeChild, insertBefore, appendChild });
  }
  const { host, errors } = result;
  expect(errors).toEqual([]);
  expect(moved).toEqual([]);
  const after = [...host.querySelectorAll('*')];
  expect(after.length === before.length && after.every((node, index) => node === before[index])).toBe(true);
  expect(host.querySelector('.site')!.textContent).toBe('top1Title 1endfirstablast+x');

  // Every part is live, and goes where it belongs.
  for (let count = 0; count < 5; count++) host.querySelector<HTMLElement>('#more')!.click();
  expect(host.querySelector('.site')!.textContent).toBe('top6manyTitle 6endfirstablast+x');
  host.querySelector<HTMLElement>('#close')!.click();
  expect(host.querySelector('.site')!.textContent).toBe('topmanyTitle 6endfirstbclast+x');
});

/** Adopts `App`, and gives the elements that were taken out of the page or moved in it. */
function adoptWatched(App: unknown): { host: HTMLElement; errors: unknown[]; moved: string[]; same: () => boolean } {
  const moved: string[] = [];
  const { removeChild, insertBefore, appendChild } = Node.prototype;
  const note = (node: Node) => {
    if (node.nodeType === 1 && node.isConnected) moved.push((node as Element).localName);
  };
  let before: Element[] = [];
  try {
    const result = adopt(App, (parsed) => {
      before = [...parsed.querySelectorAll('*')];
      Node.prototype.removeChild = function (child) { note(child); return removeChild.call(this, child) as never; };
      Node.prototype.insertBefore = function (child, next) { note(child); return insertBefore.call(this, child, next) as never; };
      Node.prototype.appendChild = function (child) { note(child); return appendChild.call(this, child) as never; };
    });
    return {
      ...result,
      moved,
      same: () => {
        const after = [...result.host.querySelectorAll('*')];
        return after.length === before.length && after.every((node, index) => node === before[index]);
      },
    };
  } finally {
    Object.assign(Node.prototype, { removeChild, insertBefore, appendChild });
  }
}

// What these programs show goes through a fragment before it has a place. The server's elements were taken out of the
// page for that and put back, so a browser counted the text it had shown already as shown once more, later.
it('leaves the page where it is when its programs build in fragments', async () => {
  const { App } = await load('fragments-in-place', `
    import { Group } from '@auwla/data';
    import { ScrollRestoration } from '@auwla/router';
    import { Transition } from '@auwla/runtime/transition';
    function Guard({ open }) {
      if (open) return <h1>open</h1>;
      return <h2>closed</h2>;
    }
    function Pair({ n }) { return <><b>{n}</b>{n > 2 ? <i>big</i> : <u>small</u>}<s>end</s></>; }
    function Rows({ rows }) { return rows.map((row) => <li key={row}>{row}</li>); }
    function Around({ children }) { return <>{children}</>; }
    export function App() {
      let n = 1;
      let open = true;
      let rows = ['a', 'b'];
      return <Group pending={<p>wait</p>} error={() => <p>failed</p>}>
        <ScrollRestoration>
          <Transition name="page">
            <Guard open={open} />
            <Around><Pair n={n} /></Around>
            <ul><Rows rows={rows} /></ul>
          </Transition>
        </ScrollRestoration>
        <button id="more" onClick={() => { n++; rows = [...rows, 'x' + n]; }}>+</button>
        <button id="turn" onClick={() => { open = !open; rows = rows.toReversed(); }}>t</button>
      </Group>;
    }
  `);
  const { host, errors, moved, same } = adoptWatched(App);
  expect(errors).toEqual([]);
  expect(moved).toEqual([]);
  expect(same()).toBe(true);
  expect(host.textContent).toBe('open1smallendab+t');

  // Every part is live, and goes where it belongs.
  host.querySelector<HTMLElement>('#more')!.click();
  host.querySelector<HTMLElement>('#more')!.click();
  expect(host.textContent).toBe('open3bigendabx2x3+t');
  host.querySelector<HTMLElement>('#turn')!.click();
  expect(host.textContent).toBe('closed3bigendx3x2ba+t');

  // Nothing of the take-over is left behind.
  mounted!.unmount();
  mounted = undefined;
  expect(host.childNodes.length).toBe(0);
});

it('leaves a page with several roots where it is', async () => {
  const { App } = await load('roots-in-place', `
    function Title({ text }) { return <h1>{text}</h1>; }
    export function App() {
      let n = 1;
      return <>{n > 1 ? <em>more</em> : null}<Title text={'n' + n} /><p>{n}</p>{n < 3 ? <i>few</i> : <b>many</b>}<button onClick={() => n++}>+</button></>;
    }
  `);
  const { host, errors, moved, same } = adoptWatched(App);
  expect(errors).toEqual([]);
  expect(moved).toEqual([]);
  expect(same()).toBe(true);
  expect(host.textContent).toBe('n11few+');
  host.querySelector('button')!.click();
  host.querySelector('button')!.click();
  expect(host.textContent).toBe('moren33many+');
  mounted!.unmount();
  mounted = undefined;
  expect(host.childNodes.length).toBe(0);
});

it('takes away what the server made for content that fails in the browser', async () => {
  const { App } = await load('fails-in-browser', `
    import { $fetch, Group } from '@auwla/data';
    function Inner({ text }) { return <em>{text}</em>; }
    function Item() {
      const item = $fetch('/api/item');
      return <section><b>before</b><Inner text={item.label} /></section>;
    }
    export function App() {
      return <main><h1>top</h1><Group suspend error={() => <p>failed</p>}><Item /></Group><footer>end</footer></main>;
    }
  `);
  const result = await render(serverOf(App), { mode: 'resolve', fetch: answering({ label: 'one' }), markers: true });
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = result.html;
  document.body.append(host);
  expect(host.textContent).toBe('topbeforeoneend');
  // Its data is not in the page, and the browser's own request is refused.
  const own = globalThis.fetch;
  globalThis.fetch = (() => Promise.resolve(new Response('no', { status: 500 }))) as unknown as typeof globalThis.fetch;
  try {
    setScheduler((run) => run());
    mounted = mount('root', App as never);
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    globalThis.fetch = own;
  }
  expect(host.textContent).toBe('topfailedend');
});

it('takes away what it had begun of content that throws in the browser', async () => {
  const { App } = await load('throws-in-browser', `
    import { $fetch, Group } from '@auwla/data';
    function Inner({ text }) {
      if (globalThis.__throwing) throw new Error('no');
      return <em>{text}</em>;
    }
    function Item() {
      const item = $fetch('/api/item');
      return <section><b>before</b><Inner text={item.label} /></section>;
    }
    export function App() {
      return <main><h1>top</h1><Group suspend error={() => <p>failed</p>}><Item /></Group><footer>end</footer></main>;
    }
  `);
  const result = await render(serverOf(App), { mode: 'resolve', fetch: answering({ label: 'one' }), markers: true });
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = result.html;
  document.body.append(host);
  const script = document.createElement('div');
  script.innerHTML = result.scriptTag;
  document.body.append(script.firstElementChild!);
  expect(host.textContent).toBe('topbeforeoneend');
  (globalThis as Record<string, unknown>).__throwing = true;
  try {
    setScheduler((run) => run());
    mounted = mount('root', App as never);
  } finally {
    delete (globalThis as Record<string, unknown>).__throwing;
  }
  expect(host.textContent).toBe('topfailedend');
});

/** A `fetch` that answers every request with `value`. */
function answering(value: unknown): typeof globalThis.fetch {
  return (() => Promise.resolve(new Response(JSON.stringify(value), {
    headers: { 'content-type': 'application/json' },
  }))) as unknown as typeof globalThis.fetch;
}

it('takes content off the page that waits in the browser, and shows it when it is ready', async () => {
  const { App } = await load('waits-in-browser', `
    import { $fetch, Group } from '@auwla/data';
    function Item() {
      const item = $fetch('/api/item');
      return <section><i>of </i><b>{item.label}</b></section>;
    }
    export function App() {
      return <main><h1>top</h1><Group suspend pending={<p>wait</p>}><Item /></Group><footer>end</footer></main>;
    }
  `);
  const answer = answering({ label: 'one' });
  const result = await render(serverOf(App), { mode: 'resolve', fetch: answer, markers: true });
  // Its data is not in the page, so the browser asks for it again.
  const host = document.createElement('div');
  host.id = 'root';
  host.innerHTML = result.html;
  document.body.append(host);
  expect(host.textContent).toBe('topof oneend');
  const own = globalThis.fetch;
  globalThis.fetch = answer;
  try {
    setScheduler((run) => run());
    mounted = mount('root', App as never);
    expect(host.textContent).toBe('topwaitend');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(host.textContent).toBe('topof oneend');
    expect(host.querySelectorAll('section').length).toBe(1);
  } finally {
    globalThis.fetch = own;
  }
});
