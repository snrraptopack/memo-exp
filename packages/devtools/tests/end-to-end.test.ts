/**
 * The devtools over a real compiled app: the app and the devtools both compiled by the Auwla
 * compiler, the app as a development build (`hot`), sharing one runtime as a page served by
 * `auwla dev` does. What the panel shows comes from the compiler's notes (`componentSource`,
 * `noteSite`) and the runtime's development records.
 */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { compileModules } from '../../compiler/src';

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

const out = join(import.meta.dir, '.out-e2e');
let registered = false;

beforeAll(() => {
  if (!GlobalRegistrator.isRegistered) {
    GlobalRegistrator.register({ url: 'http://localhost:3000' });
    registered = true;
  }
  rmSync(out, { recursive: true, force: true });
  const write = (compiled: Record<string, string>) => {
    for (const [id, code] of Object.entries(compiled)) {
      const file = join(out, id);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, code);
    }
  };
  write(compileModules({
    './app/App.tsx': APP,
    './app/main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; export const application = mount(document.querySelector('#app'), App);`,
    './form/Form.tsx': FORM,
    './form/main.ts': `import { mount } from '@auwla/runtime'; import { Form } from './Form'; export const application = mount(document.querySelector('#app'), Form);`,
  }, { entries: ['./app/main.ts', './form/main.ts'], hot: true, runtimePath: '@auwla/runtime' }));
  const source = join(import.meta.dir, '../src');
  const devtools: Record<string, string> = {};
  for (const file of readdirSync(source)) devtools[`./devtools/${file}`] = readFileSync(join(source, file), 'utf8');
  write(compileModules(devtools, { runtimePath: '@auwla/runtime' }));
});

afterAll(async () => {
  if (registered) await GlobalRegistrator.unregister();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

/** The rows of the panel section titled `title`, each as its lines joined by ` | `. */
function rows(panel: Element, title: string): string[] {
  const section = [...panel.querySelectorAll('section')].find((entry) => entry.querySelector('h2')!.textContent === title);
  return [...section!.querySelectorAll('.read')].map((row) => [...row.children].map((line) => line.classList.contains('target') || line.classList.contains('name-line')
    ? [...line.children].map((cell) => cell.textContent).filter((text) => text !== '').join(' ')
    : line.textContent).join(' | '));
}

it('shows what a selected part of a compiled app reads, and leaves the page working', async () => {
  document.body.innerHTML = '<main id="app"></main>';
  const { application } = await import(join(out, 'app/main.ts')) as { application: { unmount(): void } };
  const { startDevtools } = await import(join(out, 'devtools/index.ts')) as { startDevtools: () => { dispose(): void } };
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

  // Selecting is the devtools'; toggling is the page's, with the devtools off.
  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'KeyA', altKey: true }));
  await settle();
  (document.querySelector('input') as HTMLElement).click();
  await settle();
  expect(document.querySelector('li')!.className).toBe('done');
  devtools.dispose();
  application.unmount();
});

it('shows the reads and listener on an input rendered through a form source', async () => {
  document.body.innerHTML = '<main id="app"></main>';
  const { application } = await import(join(out, 'form/main.ts')) as { application: { unmount(): void } };
  const { startDevtools } = await import(join(out, 'devtools/index.ts')) as { startDevtools: () => { dispose(): void } };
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
