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
  const double = count * 3;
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
      <p>{\`double \${double}\`}</p>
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
  return [...section.querySelectorAll('.read')].map((row) => [...row.children].map((line) => line.classList.contains('target') || line.classList.contains('name-line')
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
  expect(rows(panel, 'What this part reads')).toEqual(['state text | → value of <input> ""']);
  expect(rows(panel, 'What it listens to')).toEqual(['<input> "Write a note" | events: [oninput]']);
  // The panel reads the page again after the app's update, so the row shows what was typed.
  const input = document.querySelector('input')!;
  input.value = 'Buy milk';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  expect(rows(shadow.querySelector('.panel')!, 'What this part reads')).toEqual(['state text | → value of <input> "Buy milk"']);

  panel = await select(document.querySelector('button')!);
  expect(rows(panel, 'What this part reads')).toEqual(['source form.pending ← $forms | → disabled of <button> false | → text of <button> "Add"']);

  panel = await select(document.querySelector('form')!);
  expect(rows(panel, 'What it listens to')).toEqual(['<form> "Add" | events: [onsubmit]', '<input> "Write a note" | events: [oninput]']);

  panel = await select(document.querySelector('li')!);
  expect(rows(panel, 'What it listens to')).toEqual(['<li> "First note" | events: [ondblclick]']);

  // The counter the user added to the demo (2026-12-06): its button showed "Nothing here changes".
  panel = await select(document.querySelectorAll('button')[1]!);
  expect(rows(panel, 'What this part reads')).toEqual(['state count | → text of <button> "Increment 10"']);
  expect(rows(panel, 'What it listens to')).toEqual(['<button> "Increment 10" | events: [onclick]']);
  panel = await select(document.querySelector('p')!);
  expect(rows(panel, 'What this part reads')).toEqual(['state count | → text of <p> "coun 10"']);

  // happy-dom lays nothing out: the notes get a place on the page, as in a browser, so a removed
  // note can be shown where it was.
  Object.defineProperty(window.HTMLLIElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ x: 20, y: 120, left: 20, top: 120, right: 220, bottom: 140, width: 200, height: 20, toJSON: () => ({}) }),
  });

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
    'state count in Notes',
    'derived double ← count in Notes',
    'ran Notes',
    'page text of <p> count "coun 10" → "coun 11"',
    'page text of <p> double "double 30" → "double 33"',
    'page text of <button> count "Increment 10" → "Increment 11"',
  ]]);
  // What the turn changed is lit up on the page.
  expect(shadow.querySelectorAll('.box.lit').length).toBe(3);

  // A double click removes a note: the list's part is removed, and the state named.
  (document.querySelector('li') as HTMLElement).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await settle();
  const removal = turns(shadow)[0]!;
  expect(removal.slice(0, 3)).toEqual(['dblclick on <li> "First note"', 'state notes in Notes', 'ran Notes']);
  expect(removal).toContain('page text of <li> note.text removed (was "First note")');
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
      'state notes in Notes',
      'state text in Notes',
      'ran Notes',
      'page value of <input> text "Milk" → ""',
      'page text of <li> note.text added "Milk"',
    ],
    [
      'input on <input> "Write a note"',
      'state text in Notes',
      'ran Notes',
      'page value of <input> text "Buy milk" → "Milk"',
    ],
  ]);

  // Slice 8: review. A turn's changes are shown on the page; ← → step through the turns.
  const trigger = (text: string) => [...shadow.querySelectorAll('.turn .trigger')].find((button) => button.textContent === text) as HTMLElement;
  trigger('click on <button> "Increment 10"').click();
  await settle();
  const tags = () => [...shadow.querySelectorAll('.review-tag')].map((tag) => tag.textContent);
  expect(shadow.querySelector('.review-bar')!.textContent).toContain('Turn 1 of 4: its changes are shown on the page.');
  expect(tags().sort()).toEqual(['"Increment 10" → "Increment 11"', '"coun 10" → "coun 11"', '"double 30" → "double 33"']);
  document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
  await settle();
  expect(shadow.querySelector('.review-bar')!.textContent).toContain('Turn 2 of 4');
  // A removed part is off the page: its place, the list it was in, is outlined (dashed) and tagged.
  const reviewBoxes = () => [...shadow.querySelectorAll('.box.review')].map((box) => box.className);
  expect(tags()).toEqual(['removed (was "First note")']);
  expect(reviewBoxes()).toEqual(['box review gone']);
  expect(shadow.querySelector('.box.review.gone')!.getAttribute('style')).toBe('display: block; left: 20px; top: 120px; width: 200px; height: 20px;');
  document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  await settle();
  expect(tags()).toEqual([]);

  // A note added and removed later: looking at the turn that added it still shows where it went.
  (document.querySelector('li') as HTMLElement).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await settle();
  expect(document.querySelector('li')).toBeNull();
  trigger('submit on <form> "Add"').click();
  await settle();
  expect(tags().sort()).toEqual(['"Milk" → ""', 'added "Milk", gone now']);
  expect(reviewBoxes().sort()).toEqual(['box review', 'box review gone']);
  trigger('dblclick on <li> "Milk"').click();
  await settle();
  expect(tags()).toEqual(['removed (was "Milk")']);
  document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  await settle();
  // Milk again, for what follows.
  field.value = 'Milk';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  await settle();
  expect(document.querySelector('li')!.textContent).toBe('Milk');

  // Copy report puts the recording, oldest first, on the clipboard.
  let copiedText = '';
  Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copiedText = text; } } });
  ([...shadow.querySelectorAll('.head-actions .clear')].find((button) => button.textContent === 'Copy report') as HTMLElement).click();
  await settle();
  const reported = copiedText.split('\n');
  expect(reported.slice(0, 2)).toEqual(['Auwla devtools recording: 7 turns, oldest first', '']);
  expect(reported[2]).toMatch(/^1\. click on <button> "Increment 10" \([\d.]+ ms\)$/);
  expect(copiedText).toContain('   - state: count (Notes)');
  expect(copiedText).toContain('   - page: text of <p> (count): "coun 10" → "coun 11"');
  expect(shadow.querySelector('.review-bar')!.textContent).toContain('Copied: paste it into an issue or a message.');

  // Stopping keeps the turns; clicks select again.
  document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'r' }));
  await settle();
  expect(turns(shadow).length).toBe(7);
  increment.click();
  await settle();
  expect(increment.textContent).toBe('Increment 11');
  // Clear, in the Turns tab (the click selected the button, which showed Inspect), empties the list.
  ([...shadow.querySelectorAll('.panel .tab')].find((tab) => tab.textContent!.startsWith('Turns')) as HTMLElement).click();
  await settle();
  ([...shadow.querySelectorAll('.panel .clear')].find((button) => button.textContent === 'Clear') as HTMLElement).click();
  await settle();
  expect(turns(shadow)).toEqual([]);
  expect(shadow.querySelector('.panel .empty')!.textContent).toBe('Press Record (R), then use the page.');

  // Slice 6: what can change a part, marked on the page, and "Do it for me".
  const changers = () => [...shadow.querySelectorAll('.changer')].map((row) => [...row.children].map((cell) => cell.textContent).join(' | '));
  panel = await select(document.querySelectorAll('p')[1]!);
  expect(rows(panel, 'What this part reads')).toEqual(['derived double ← count | → text of <p> "double 33"']);
  expect(changers()).toEqual(['1 | <button> "Increment 11"onclick · changes count | Do it for me']);
  panel = await select(document.querySelector('p')!);
  expect(changers()).toEqual(['1 | <button> "Increment 11"onclick · changes count | Do it for me']);
  expect(shadow.querySelectorAll('.mark').length).toBe(1);
  (shadow.querySelector('.changer .do') as HTMLElement).click();
  await settle();
  await settle();
  expect(increment.textContent).toBe('Increment 12');
  expect(shadow.querySelector('.tip')!.textContent).toContain('Recording: use a marked control');
  // The selection stays selected and Inspect stays open, with the new value (the user, 2026-12-06).
  expect(shadow.querySelector('.box.selected')!.getAttribute('style')).not.toContain('display: none');
  expect(rows(shadow.querySelector('.panel')!, 'What this part reads')).toEqual(['state count | → text of <p> "coun 12"']);
  expect(changers()).toEqual(['1 | <button> "Increment 12"onclick · changes count | Do it for me']);
  const turnsTab = [...shadow.querySelectorAll('.panel .tab')].find((tab) => tab.textContent!.startsWith('Turns')) as HTMLElement;
  expect(turnsTab.textContent).toBe('Turns 1');
  turnsTab.click();
  await settle();
  expect(turns(shadow)[0]!.slice(0, 2)).toEqual(['click on <button> "Increment 11"', 'state count in Notes']);
  // The mark stays as long as the part is selected, recording or not.
  expect(shadow.querySelectorAll('.mark').length).toBe(1);
  document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'r' }));
  await settle();
  expect(shadow.querySelectorAll('.mark').length).toBe(1);

  // A part the list shows: adding a note, removing one, or typing (which can't be done for you).
  panel = await select(document.querySelector('ul')!);
  expect(changers()).toEqual([
    '1 | <form> "Add"onsubmit · changes notes | Do it for me',
    '2 | <li> "Milk"ondblclick · changes notes | Do it for me',
  ]);
  panel = await select(document.querySelector('input')!);
  // Typing can't be done for you: no button, and the field is listed for you to use.
  expect(changers()).toEqual(['1 | <form> "Add"onsubmit · changes text | Do it for me', '2 | <input> "Write a note"oninput · changes text']);
  devtools.dispose();
});

/** Each recorded turn, newest first, as the panel lists them. */
function turns(shadow: ShadowRoot): string[][] {
  return [...shadow.querySelectorAll('.turn')].map((turn) => [
    turn.querySelector('.trigger')!.textContent!,
    ...[...turn.querySelectorAll('.detail')].map((line) => line.textContent!),
    ...[...turn.querySelectorAll('.step')].map((step) => {
      const what = step.querySelector('.what')!;
      const parts = what.children.length === 0 ? [what.textContent!] : [...what.children].map((cell) => cell.textContent!.trim());
      return [step.querySelector('.kind')!.textContent, ...parts].join(' ');
    }),
  ]);
}
