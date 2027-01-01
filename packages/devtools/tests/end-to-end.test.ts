/**
 * The devtools, as they are published, over real apps compiled as a development build (`hot`), as
 * `auwla dev` serves them. What the panel shows comes from the compiler's notes (`componentSource`,
 * `noteSite`, `noteStates`) and the runtime's development records.
 */
import { afterAll, afterEach, beforeAll, expect, it } from 'bun:test';
import { join } from 'node:path';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { builtDevtools, emptyFolder, pageIsQuiet, press, rows, settle, words, writeModules, type StartDevtools } from './helpers';

const APPS = {
  Todos: `
export function Todos() {
  let todos = [{ id: 1, text: 'Write release notes', done: false }];
  const toggle = (todo) => { todo.done = !todo.done; };
  return (
    <ul>
      {todos.map((todo) => (
        <li key={todo.id} class={todo.done ? 'done' : ''}>
          <input type="checkbox" checked={todo.done} onClick={() => toggle(todo)} />
          <span>{todo.text}</span>
        </li>
      ))}
    </ul>
  );
}
`,
  Form: `
export function Form() {
  let text = '';
  const attributes = { name: 'text' };
  const form = $forms(async () => text);

  function updateText(event: InputEvent) {
    text = (event.currentTarget as HTMLInputElement).value;
  }

  return (
    <form onSubmit={form.submit}>
      <input {...attributes} value={text} onInput={updateText} />
      <button disabled={form.pending}>{form.pending ? 'Adding…' : text}</button>
    </form>
  );
}
`,
  Pages: `
export function Pages() {
  return (
    <div>
      <section route="/"><a route-to="/about">About us</a></section>
      <section route="/about"><h1>About</h1></section>
    </div>
  );
}
`,
  Counters: `
function Rows({ step, rows }) {
  return <div><button class="next" onClick={() => { step.by++; }}>{step.by}</button>{rows.map((row) => <b key={row}>{row}</b>)}</div>;
}
function Steps() {
  const step = { by: 1 };
  return <Rows step={step} rows={[1, 2]} />;
}
function Counter({ name }) {
  let count = 0;
  return <p class={name}><button onClick={() => count++}>{name}</button><i>{count}</i></p>;
}
export function Counters() {
  return <main><Steps /><Counter name="one" /><Counter name="two" /></main>;
}
`,
};

const out = emptyFolder('.out-e2e');
let registered = false;
let startDevtools: StartDevtools;
let shadow: ShadowRoot;
let close = () => {};

beforeAll(async () => {
  if (!GlobalRegistrator.isRegistered) {
    GlobalRegistrator.register({ url: 'http://localhost:3000' });
    registered = true;
  }
  startDevtools = await builtDevtools(out);
  const { compileModules } = await import('../../compiler/src');
  const modules = Object.entries(APPS).flatMap(([name, source]) => [
    [`./${name}/App.tsx`, source],
    [`./${name}/main.ts`, `import { mount } from '@auwla/runtime'; import { ${name} } from './App'; export const application = mount(document.querySelector('#app'), ${name});`],
  ]);
  const entries = Object.keys(APPS).map((name) => `./${name}/main.ts`);
  writeModules(out, compileModules(Object.fromEntries(modules), { entries, hot: true, runtimePath: '@auwla/runtime' }));
});

afterEach(() => close());

afterAll(async () => {
  if (registered) await GlobalRegistrator.unregister();
});

/** One of the apps, with the devtools on. */
async function open(app: keyof typeof APPS): Promise<void> {
  document.body.innerHTML = '<main id="app"></main>';
  const { application } = await import(join(out, app, 'main.ts')) as { application: { unmount(): void } };
  const devtools = startDevtools();
  close = () => {
    devtools.dispose();
    application.unmount();
  };
  await settle();
  shadow = document.querySelector('auwla-devtools')!.shadowRoot!;
  await press(document.body, { code: 'KeyA', altKey: true });
}

const element = (selector: string) => document.querySelector<HTMLElement>(`#app ${selector}`)!;
const panel = () => shadow.querySelector('.panel')!;

async function select(selector: string): Promise<void> {
  element(selector).click();
  await settle();
}

it('shows what a selected part of a compiled app shows, and leaves the page working', async () => {
  await open('Todos');
  await select('li');

  expect(panel().querySelector('h1')!.textContent).toBe('Todos');
  expect(panel().querySelector('.title > .at')!.textContent).toBe('Todos/App.tsx:2');
  expect(rows(panel(), 'What it shows')).toEqual([
    'row todo.done ← todos | class of <li> "" Todos/App.tsx:8 | checked of <input> false Todos/App.tsx:9',
    'row todo.text ← todos | text of <span> "Write release notes" Todos/App.tsx:10',
  ]);
  expect(rows(panel(), 'What it listens to')).toEqual(['click on <input> | Todos/App.tsx:9']);

  // The click that picked the part was the devtools'; once picking is off they are the page's.
  expect(element('li').className).toBe('');
  await press(document.body, { key: 'v' });
  element('input').click();
  await settle();
  expect(element('li').className).toBe('done');
  expect(rows(panel(), 'What it shows')[0]).toContain('class of <li> "done"');
  expect(rows(panel(), 'What Todos holds')).toEqual(['state todos | [{ id: 1, text: "Write release notes", done: true }]']);
});

it('follows a name to the component that holds it: the same name in another one is another state', async () => {
  await open('Counters');
  await select('.two i');
  const changers = () => rows(panel(), 'What can change it');
  expect(changers()).toEqual(['click on <button> "two" changes count Counters/App.tsx:11 | Do it']);

  // `Steps` returns nothing but `Rows`, which wrote the markup; the state is that of `Steps`, handed on.
  await select('.next');
  expect(panel().querySelector('h1')!.textContent).toBe('Rows');
  expect(words(panel().querySelector('.crumbs')!)).toBe('Counters › Steps ›');
  expect(changers()).toEqual(['click on <button> "1" changes step Counters/App.tsx:3 | Do it']);
});

it('observes a click on a link as what started the change of page', async () => {
  await open('Pages');
  await press(document.body, { key: 'o' });
  // The router loads what it goes to another page with once the first page is there.
  for (let waited = 0; waited < 3; waited++) await pageIsQuiet();
  element('a').click();
  for (let tries = 0; tries < 40 && document.querySelector('h1') === null; tries++) await settle();
  await pageIsQuiet();
  await pageIsQuiet();

  expect(document.querySelector('h1')!.textContent).toBe('About');
  expect([...shadow.querySelectorAll('.turn .trigger')].map((trigger) => trigger.textContent)).toEqual(['click on <a> "About us"']);
  expect(words(shadow.querySelector('.turn .step')!)).toBe('went / → /about');
});

it('shows the state and the listener of an input rendered through a form source', async () => {
  await open('Form');
  await select('input');
  expect(rows(panel(), 'What it shows')).toEqual(['state text | value of <input> "" Form/App.tsx:13']);
  expect(rows(panel(), 'What it listens to')).toEqual(['input on <input> | Form/App.tsx:13']);

  await press(document.body, { code: 'KeyA', altKey: true });
  const input = element('input') as HTMLInputElement;
  input.value = 'Draft';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  expect(element('button').textContent).toBe('Draft');
});
