/**
 * A small notes page, used as a person would with the devtools on: what each part shows and what can change it, each thing
 * that is done with all that follows from it, and the report. Its form and button are built by the runtime from props, its
 * input is stored markup. Otherwise as `end-to-end.test.ts`.
 */
import { afterAll, afterEach, beforeAll, expect, it } from 'bun:test';
import { join } from 'node:path';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { compileModules } from '../../compiler/src';
import { builtDevtools, emptyFolder, pageIsQuiet, press as pressOn, rows, settle, words, writeModules, type StartDevtools } from './helpers';

/** The notes page's markup, with a local list in place of its server. */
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

const out = emptyFolder('.out-notes');
let registered = false;
let startDevtools: StartDevtools;
let shadow: ShadowRoot;
let close = () => {};

afterEach(() => close());

beforeAll(async () => {
  startDevtools = await builtDevtools(out);
  if (!GlobalRegistrator.isRegistered) {
    GlobalRegistrator.register({ url: 'http://localhost:3000' });
    registered = true;
  }
  writeModules(out, compileModules({
    './app/Notes.tsx': NOTES,
    './app/notes-main.ts': `import { mount } from '@auwla/runtime'; import { Notes } from './Notes'; export const start = () => mount(document.querySelector('#notes'), Notes);`,
  }, { entries: ['./app/notes-main.ts'], hot: true, runtimePath: '@auwla/runtime' }));
});

afterAll(async () => {
  if (registered) await GlobalRegistrator.unregister();
});

const press = (key: string) => pressOn(document.body, { key });
const element = (selector: string, at = 0) => document.querySelectorAll<HTMLElement>(`#notes ${selector}`)[at]!;
const panel = () => shadow.querySelector('.panel')!;
const shows = () => rows(panel(), 'What it shows');
const changers = () => rows(panel(), 'What can change it');
const line = (text: string) => `app/Notes.tsx:${NOTES.split('\n').findIndex((written) => written.includes(text)) + 1}`;

/** The page with the devtools on. */
async function open(): Promise<void> {
  document.body.innerHTML = '<main id="notes"></main>';
  const { start } = await import(join(out, 'app/notes-main.ts')) as { start(): { unmount(): void } };
  const application = start();
  const devtools = startDevtools();
  close = () => {
    devtools.dispose();
    application.unmount();
  };
  await settle();
  shadow = document.querySelector('auwla-devtools')!.shadowRoot!;
  await pressOn(document.body, { code: 'KeyA', altKey: true });
}

async function select(part: HTMLElement): Promise<void> {
  part.click();
  await settle();
}

async function type(text: string): Promise<void> {
  const field = element('input') as HTMLInputElement;
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await pageIsQuiet();
}

async function add(text: string): Promise<void> {
  await type(text);
  element('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await pageIsQuiet();
}

async function remove(note: HTMLElement): Promise<void> {
  note.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await pageIsQuiet();
}

/** Each reaction, newest first, as the panel lists it: what was done, then its steps, without the component and the line. */
function reactions(): string[][] {
  return [...shadow.querySelectorAll('.turn')].map((turn) => [
    turn.querySelector('.trigger')!.textContent!,
    ...[...turn.querySelectorAll('.step')].map((step) => {
      const what = [...step.querySelector('.what')!.children].filter((part) => !part.classList.contains('sub'));
      return [step.querySelector('.kind')!, ...what].map(words).join(' ');
    }),
  ]);
}

it('tells what each part shows, where that is written, and which controls change it', async () => {
  await open();
  const typing = `input on <input> "Write a note" changes text ${line('onInput')}`;
  const counting = `click on <button> "Increment 10" changes count ${line('onClick')} | Do it`;
  const submitting = (changes: string) => `submit on <form> "Add" changes ${changes} ${line('onSubmit')} | Do it`;

  await select(element('input'));
  expect(shows()).toEqual([`state text | value of <input> "" ${line('onInput')}`]);
  expect(rows(panel(), 'What it listens to')).toEqual([`input on <input> "Write a note" | ${line('onInput')}`]);
  // Typing can't be done for you: no button.
  expect(changers()).toEqual([submitting('text'), typing]);

  await select(element('button'));
  expect(shows()).toEqual([`data form.pending ← $forms | disabled of <button> false ${line('"submit"')} | text of <button> "Add" ${line('"submit"')}`]);

  // Of the rows of a list the nearest one's control, however many there are.
  await select(element('li'));
  expect(shows()).toEqual([`row note.text ← notes | text of <li> "First note" ${line('<li')}`]);
  expect(changers()).toEqual([submitting('notes'), `dblclick on <li> "First note" changes notes ${line('<li')} | Do it`]);

  await select(element('p', 1));
  expect(shows()).toEqual([`derived double ← count | text of <p> "double 30" ${line('double $')}`]);
  expect(changers()).toEqual([counting]);
  expect(rows(panel(), 'What Notes holds')).toEqual([
    'state notes | [{ id: 1, text: "First note" }]', 'state text | ""', 'state count | 10', 'derived double ← count | 30',
    'data form ← $forms | { pending: false }',
  ]);

  // The panel reads the page again after the app's update, so the row shows what was typed.
  await select(element('input'));
  await press('v');
  await type('Buy milk');
  expect(shows()).toEqual([`state text | value of <input> "Buy milk" ${line('onInput')}`]);
});

it('observes each thing that is done, with the state it changed and what the page shows then', async () => {
  await open();
  await press('o');
  expect(shadow.querySelector('.tip')!.textContent).toBe('Observing: use the page as you always do.');
  expect(shadow.querySelector('.panel .empty')!.textContent).toBe('Use the page. Each thing you do is listed here with all that follows from it.');

  element('button', 1).click();
  await pageIsQuiet();
  expect(reactions()).toEqual([[
    'click on <button> "Increment 10"',
    'state count 10 → 11',
    'derived double 30 → 33',
    'page text of <p> "coun 10" → "coun 11"',
    'page text of <p> "double 30" → "double 33"',
    'page text of <button> "Increment 10" → "Increment 11"',
  ]]);
  expect(words(shadow.querySelector('.turn > .at')!)).toBe(line('onClick'));
  // What it changed is lit up on the page.
  expect(shadow.querySelectorAll('.box.lit').length).toBe(3);

  await remove(element('li'));
  expect(element('li')).toBeUndefined();
  expect(reactions()[0]).toEqual([
    'dblclick on <li> "First note"', 'state notes[0] removed (was { id: 1, text: "First note" })', 'page <li> removed "First note"',
  ]);

  // What the form's async action changes later belongs to the submit. The Add button, which the runtime builds again, is
  // not "removed" and "added".
  await add('Milk');
  expect(reactions().slice(0, 2)).toEqual([
    [
      'submit on <form> "Add"',
      'state notes[0] added { id: 1, text: "Milk" }',
      'state text "Milk" → ""',
      'page value of <input> "Milk" → ""',
      'page <li> added "Milk"',
    ],
    ['input on <input> "Write a note"', 'state text "" → "Milk"', 'page value of <input> "" → "Milk"'],
  ]);

  // Stopping keeps the list; Clear empties it.
  await press('o');
  expect(reactions()).toHaveLength(4);
  element('button', 1).click();
  await pageIsQuiet();
  expect(reactions()).toHaveLength(4);
  (shadow.querySelector('.panel .clear') as HTMLElement).click();
  await settle();
  expect(reactions()).toEqual([]);
});

it('shows on the page what a reaction changed, also where a part was that is gone', async () => {
  // happy-dom lays nothing out: the notes get a place on the page, as in a browser.
  Object.defineProperty(window.HTMLLIElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ x: 20, y: 120, left: 20, top: 120, right: 220, bottom: 140, width: 200, height: 20, toJSON: () => ({}) }),
  });
  await open();
  const tags = () => [...shadow.querySelectorAll('.review-tag')].map((tag) => tag.textContent).sort();
  const boxes = () => [...shadow.querySelectorAll('.box.review')].map((box) => box.className).sort();
  const review = async (trigger: string) => {
    ([...shadow.querySelectorAll('.turn .trigger')].find((button) => button.textContent === trigger) as HTMLElement).click();
    await settle();
  };
  await press('o');
  await pageIsQuiet();
  element('button', 1).click();
  await pageIsQuiet();
  await remove(element('li'));

  await review('click on <button> "Increment 10"');
  expect(tags()).toEqual(['"Increment 10" → "Increment 11"', '"coun 10" → "coun 11"', '"double 30" → "double 33"']);
  await press('ArrowRight');
  // A removed part is off the page: where it was is outlined (dashed) and tagged.
  expect(tags()).toEqual(['removed (was "First note")']);
  expect(boxes()).toEqual(['box review gone']);
  expect(shadow.querySelector('.box.review.gone')!.getAttribute('style')).toBe('display: block; left: 20px; top: 120px; width: 200px; height: 20px;');
  await press('Escape');
  expect(tags()).toEqual([]);

  // A note added and removed later: looking at what added it still shows where it went.
  await add('Milk');
  await remove(element('li'));
  await review('submit on <form> "Add"');
  expect(tags()).toEqual(['"Milk" → ""', 'added "Milk", gone now']);
  expect(boxes()).toEqual(['box review', 'box review gone']);
});

it('does for you what changes a part, and puts the part and what happened into one report', async () => {
  await open();
  let copied = '';
  Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied = text; } } });

  await select(element('p'));
  (shadow.querySelector('.changer .do') as HTMLElement).click();
  await pageIsQuiet();
  expect(element('button', 1).textContent).toBe('Increment 11');
  // The part stays selected and its tab open, with the new value.
  expect(shadow.querySelector('.box.selected')!.getAttribute('style')).not.toContain('display: none');
  expect(shows()).toEqual([`state count | text of <p> "coun 11" ${line('coun $')}`]);
  expect([...shadow.querySelectorAll('.panel .tab')].map((tab) => tab.textContent)).toEqual(['Selected', 'Observed 1', 'Server']);
  expect(shadow.querySelector('footer .sub')!.textContent).toBe('In the report: 1 part and 1 reaction');

  await press('c');
  expect(copied).toContain('## <p> "coun 11" in Notes');
  expect(copied).toContain(`- Can be changed by:\n  - click on <button> "Increment 11": changes count, \`${line('onClick')}\``);
  expect(copied).toMatch(/## What happened, oldest first\n\n### 1\. click on <button> "Increment 10" \([\d.]+ ms\)/);
  expect(copied).toContain(`- State: count 10 → 11 (Notes, \`${line('let count')}\`)`);
  expect(copied).toContain(`- Derived: double 30 → 33 (Notes, \`${line('const double')}\` ← count)`);
  expect(copied).toContain(`- Page: text of <p> "coun 10" → "coun 11" from \`count\` (Notes, \`${line('coun $')}\`)`);

  // One reaction by itself.
  ([...shadow.querySelectorAll('.panel .tab')][1] as HTMLElement).click();
  await settle();
  ([...shadow.querySelectorAll('.turn .link')].find((button) => button.textContent === 'Copy this one') as HTMLElement).click();
  await settle();
  expect(copied).not.toContain('in Notes\n');
  expect(copied).toContain('- State: count 10 → 11');
});
