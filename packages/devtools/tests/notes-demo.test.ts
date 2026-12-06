/**
 * The Notes demo (`demo/src/App.auwla`) as a regression case for "What this part reads": its form
 * and button are built by the runtime from props, its input is stored markup. Otherwise as
 * `end-to-end.test.ts`: the devtools over a real compiled app: the app and the devtools both compiled by the Auwla
 * compiler, the app as a development build (`hot`), sharing one runtime as a page served by
 * `auwla dev` does. What the panel shows comes from the compiler's notes (`componentSource`,
 * `noteSite`) and the runtime's development records.
 */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { compileModules } from '../../compiler/src';

/** The Notes demo's markup (`demo/src/App.auwla`), with a local list in place of its server. */
const NOTES = `
export function Notes() {
  let notes = [{ id: 1, text: 'First note' }];
  let text = '';
  let count = 10;
  const form = $forms(async () => {
    notes = [...notes, { id: notes.length + 1, text }];
    text = '';
    return 1;
  });
  function updateText(event) { text = event.currentTarget.value; }
  function remove(id) { notes = notes.filter((note) => note.id !== id); }
  return (
    <section class="notes">
      <form class="add" onSubmit={form.submit}>
        <input name="text" aria-label="New note" placeholder="Write a note" maxlength={200} value={text} onInput={updateText} />
        <button type="submit" disabled={form.pending}>{form.pending ? 'Adding…' : 'Add'}</button>
      </form>
      <ul>
        {notes.map((note) => <li key={note.id} onDoubleClick={() => remove(note.id)}>{note.text}</li>)}
      </ul>
      <p>{\`coun \${count}\`}</p>
      <button onClick={() => count++}>{\`Increment \${count}\`}</button>
    </section>
  );
}
`;

const out = join(import.meta.dir, '.out-notes');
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
    './app/Notes.tsx': NOTES,
    './app/notes-main.ts': `import { mount } from '@auwla/runtime'; import { Notes } from './Notes'; mount(document.querySelector('#notes'), Notes);`,
  }, { entries: ['./app/notes-main.ts'], hot: true, runtimePath: '@auwla/runtime' }));
  const source = join(import.meta.dir, '../src');
  const devtools: Record<string, string> = {};
  for (const file of readdirSync(source)) devtools[`./devtools/${file}`] = readFileSync(join(source, file), 'utf8');
  // Built as the dev server builds them, in the app's graph with \`hot\`: their own state changes
  // are noted too, and must not be recorded as the page's (2026-12-06).
  write(compileModules(devtools, { hot: true, runtimePath: '@auwla/runtime' }));
});

afterAll(async () => {
  if (registered) await GlobalRegistrator.unregister();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

/** The rows of the panel section titled `title`, each as its lines joined by ` | `. */
function rows(panel: Element, title: string): string[] {
  const section = [...panel.querySelectorAll('section')].find((entry) => entry.querySelector('h2')!.textContent === title);
  if (section === undefined) return [];
  return [...section.querySelectorAll('.read')].map((row) => [...row.children].map((line) => line.classList.contains('target')
    ? [...line.children].map((cell) => cell.textContent).filter((text) => text !== '').join(' ')
    : line.textContent).join(' | '));
}

it('shows what each part of the Notes demo reads and listens to', async () => {
  // A review of slice 4: the demo's input sits in a form, which a component reading a data source
  // has the runtime build from props; the input noted nothing, the form one note of its markup.
  document.body.innerHTML = '<main id="notes"></main>';
  await import(join(out, 'app/notes-main.ts'));
  const { startDevtools } = await import(join(out, 'devtools/index.ts')) as { startDevtools: () => { dispose(): void } };
  const devtools = startDevtools();
  await settle();
  const shadow = document.querySelector('auwla-devtools')!.shadowRoot!;
  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'KeyA', altKey: true }));
  await settle();
  const select = async (element: Element) => {
    (element as HTMLElement).click();
    await settle();
    return shadow.querySelector('.panel')!;
  };

  let panel = await select(document.querySelector('input')!);
  expect(rows(panel, 'What this part reads')).toEqual(['text | → value of <input> ""']);
  expect(rows(panel, 'What it listens to')).toEqual(['input on <input> "Write a note" | runs updateText']);
  // The panel reads the page again after the app's update, so the row shows what was typed.
  const input = document.querySelector('input')!;
  input.value = 'Buy milk';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  expect(rows(shadow.querySelector('.panel')!, 'What this part reads')).toEqual(['text | → value of <input> "Buy milk"']);

  panel = await select(document.querySelector('button')!);
  expect(rows(panel, 'What this part reads')).toEqual(['form.pending | → disabled of <button> false | → text of <button> "Add"']);

  panel = await select(document.querySelector('form')!);
  expect(rows(panel, 'What it listens to')).toEqual(['submit on <form> "Add" | runs form.submit', 'input on <input> "Write a note" | runs updateText']);

  panel = await select(document.querySelector('li')!);
  expect(rows(panel, 'What it listens to')).toEqual(['dblclick on <li> "First note" | runs () => remove(note.id)']);

  // The counter the user added to the demo (2026-12-06): its button showed "Nothing here changes".
  panel = await select(document.querySelectorAll('button')[1]!);
  expect(rows(panel, 'What this part reads')).toEqual(['count | → text of <button> "Increment 10"']);
  expect(rows(panel, 'What it listens to')).toEqual(['click on <button> "Increment 10" | runs () => count++']);
  panel = await select(document.querySelector('p')!);
  expect(rows(panel, 'What this part reads')).toEqual(['count | → text of <p> "coun 10"']);

  // Slice 5: recording. \`R\` starts it; clicks then go to the page, and each turn is listed.
  document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'r' }));
  await settle();
  expect(shadow.querySelector('.tip')!.textContent).toContain('Recording');
  expect(shadow.querySelector('.panel .empty')!.textContent).toBe('Use the page: each change it makes is listed here.');
  const increment = document.querySelectorAll('button')[1] as HTMLElement;
  increment.click();
  await settle();
  expect(increment.textContent).toBe('Increment 11');
  expect(turns(shadow)).toEqual([[
    'click on <button> "Increment 10"',
    'runs () => count++',
    'State count (Notes)',
    'Ran again Notes',
    'count → text of <p> "coun 10" → "coun 11"',
    'count → text of <button> "Increment 10" → "Increment 11"',
  ]]);
  // What the turn changed is lit up on the page.
  expect(shadow.querySelectorAll('.box.lit').length).toBe(2);

  // A double click removes a note: the list's part is removed, and the state named.
  (document.querySelector('li') as HTMLElement).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await settle();
  const removal = turns(shadow)[0]!;
  expect(removal.slice(0, 4)).toEqual(['dblclick on <li> "First note"', 'runs () => remove(note.id)', 'State notes (Notes)', 'Ran again Notes']);
  expect(removal).toContain('note.text → text of <li> removed (was "First note")');
  expect(document.querySelector('li')).toBeNull();

  // Adding a note: the submit is one turn; what its async action changes later is another.
  const field = document.querySelector('input')!;
  field.value = 'Milk';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  await settle();
  // Each site once: the Add button the runtime builds again is not "removed" and "added".
  expect(turns(shadow).slice(0, 2)).toEqual([
    [
      'submit on <form> "Add"',
      'runs form.submit',
      'State notes (Notes), text (Notes)',
      'Ran again Notes',
      'text → value of <input> "Milk" → ""',
      'note.text → text of <li> added "Milk"',
    ],
    [
      'input on <input> "Write a note"',
      'runs updateText',
      'State text (Notes)',
      'Ran again Notes',
      'text → value of <input> "Buy milk" → "Milk"',
    ],
  ]);

  // Stopping keeps the turns; clicks select again.
  document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'r' }));
  await settle();
  expect(turns(shadow).length).toBe(4);
  increment.click();
  await settle();
  expect(increment.textContent).toBe('Increment 11');
  devtools.dispose();
  // Many steps over a compiled app in happy-dom: past the default five seconds here.
}, 30_000);

/** Each recorded turn, newest first, as its lines. */
function turns(shadow: ShadowRoot): string[][] {
  return [...shadow.querySelectorAll('.turn')].map((turn) => [
    turn.querySelector('.trigger')!.textContent!,
    ...[...turn.querySelectorAll('.runs')].map((line) => line.textContent!),
    ...[...turn.querySelectorAll('.line, .change')].map((line) => [...line.children].map((cell) => cell.textContent).join(' ')),
  ]);
}
