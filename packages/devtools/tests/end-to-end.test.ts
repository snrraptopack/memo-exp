/**
 * The devtools, as they are published, over a real app compiled as a development build (`hot`), as
 * `auwla dev` serves one. What the panel shows comes from the compiler's notes (`componentSource`,
 * `noteSite`) and the runtime's development records.
 */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { join } from 'node:path';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { compileModules } from '../../compiler/src';
import { builtDevtools, emptyFolder, rows, settle, writeModules, type StartDevtools } from './helpers';

const APP = `
export function App() {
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
`;

const FORM = `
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
`;

const out = emptyFolder('.out-e2e');
let registered = false;
let startDevtools: StartDevtools;

beforeAll(async () => {
  startDevtools = await builtDevtools(out);
  if (!GlobalRegistrator.isRegistered) {
    GlobalRegistrator.register({ url: 'http://localhost:3000' });
    registered = true;
  }
  writeModules(out, compileModules({
    './app/App.tsx': APP,
    './app/main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; export const application = mount(document.querySelector('#app'), App);`,
    './form/Form.tsx': FORM,
    './form/main.ts': `import { mount } from '@auwla/runtime'; import { Form } from './Form'; export const application = mount(document.querySelector('#app'), Form);`,
  }, { entries: ['./app/main.ts', './form/main.ts'], hot: true, runtimePath: '@auwla/runtime' }));
});

afterAll(async () => {
  if (registered) await GlobalRegistrator.unregister();
});

it('shows what a selected part of a compiled app reads, and leaves the page working', async () => {
  document.body.innerHTML = '<main id="app"></main>';
  const { application } = await import(join(out, 'app/main.ts')) as { application: { unmount(): void } };
  const devtools = startDevtools();
  await settle();
  const shadow = document.querySelector('auwla-devtools')!.shadowRoot!;
  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'KeyA', altKey: true }));
  await settle();
  (document.querySelector('li') as HTMLElement).click();
  await settle();

  const panel = shadow.querySelector('.panel')!;
  expect(panel.querySelector('h1')!.textContent).toBe('App');
  expect(panel.querySelector('.sub')!.textContent).toBe('./app/App.tsx:2');
  expect(rows(panel, 'What this part reads')).toEqual([
    'todo.done | → class of <li> "" | → checked of <input> false',
    'todo.text | → text of <span> "Write release notes"',
  ]);
  expect(rows(panel, 'What it listens to')).toEqual(['<input> | events: [onclick]']);

  // The click that picked the part was the devtools'; the next one is the page's.
  expect(document.querySelector('li')!.className).toBe('');
  (document.querySelector('input') as HTMLElement).click();
  await settle();
  expect(document.querySelector('li')!.className).toBe('done');
  expect(rows(shadow.querySelector('.panel')!, 'What this part reads')[0]).toBe('todo.done | → class of <li> "done" | → checked of <input> true');
  devtools.dispose();
  application.unmount();
});

it('shows the reads and listener on an input rendered through a form source', async () => {
  document.body.innerHTML = '<main id="app"></main>';
  const { application } = await import(join(out, 'form/main.ts')) as { application: { unmount(): void } };
  const devtools = startDevtools();
  const shadow = document.querySelector('auwla-devtools')!.shadowRoot!;
  const input = document.querySelector<HTMLInputElement>('#app input')!;

  try {
    await settle();
    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'KeyA', altKey: true }));
    await settle();
    input.click();
    await settle();

    const panel = shadow.querySelector('.panel')!;
    expect(rows(panel, 'What this part reads')).toEqual(['state text | → value of <input> ""']);
    expect(rows(panel, 'What it listens to')).toEqual(['<input> | events: [oninput]']);

    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'KeyA', altKey: true }));
    await settle();
    input.value = 'Draft';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(document.querySelector('#app button')?.textContent).toBe('Draft');
  } finally {
    devtools.dispose();
    application.unmount();
  }
});
