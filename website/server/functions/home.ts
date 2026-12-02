import { define } from '#server/define';
import { renderCodeBlock } from '#server/documentation';

const counter = `// Counter.auwla
export function Counter() {
  let count = 0;
  const doubled = count * 2;

  function increment() {
    count++;
  }

  return (
    <button onClick=increment>
      "{count} × 2 = {doubled}"
    </button>
  );
}`;

const live = `// server/functions/notes.ts
import { define } from '../define';

export const getNotes = define.function({
  async get({ services }) {
    return services.notes.list();
  },

  live: () => ['notes'],
});

export const addNote = define.function({
  async post({ services }, text: string) {
    return services.notes.add(text);
  },

  updates: () => ['notes'],
});`;

const page = `// src/Notes.auwla
import { getNotes } from '#server-functions';

export function Notes() {
  const notes = getNotes();

  return (
    <ul>
      for (const note of notes) {
        <li key={note.id}>note.text</li>
      }
    </ul>
  );
}`;

/** The home page's code samples, highlighted as the docs highlight theirs. */
export const getHomeSamples = define.function({
  async get() {
    const [counterHtml, liveHtml, pageHtml] = await Promise.all([
      renderCodeBlock(counter, 'auwla'),
      renderCodeBlock(live, 'ts'),
      renderCodeBlock(page, 'auwla'),
    ]);
    return { counter: counterHtml, live: liveHtml, page: pageHtml };
  },
});
