// Server functions run only on the server. The browser imports the same names from
// `#server-functions`, where each one is a request to this server.
import { error } from '@auwla/server';
import { define } from '../define';

export const getNotes = define.function({
  async get({ services }) {
    return services.notes.list();
  },

  // Readers of `getNotes` stay current: a function whose `updates` names this key sends them the
  // new list when it succeeds.
  live: () => ['notes'],
});

export const addNote = define.function({
  async post({ services }, text: string) {
    const trimmed = text.trim();
    if (trimmed === '') return error({ message: 'Write something first.' }, { status: 400 });
    if (trimmed.length > 200) return error({ message: 'Keep it under 200 characters.' }, { status: 400 });
    return services.notes.add(trimmed);
  },

  updates: () => ['notes'],
});

export const toggleNote = define.function({
  async patch({ services }, id: string) {
    const updated = await services.notes.toggle(id);
    if (updated === null) return error({ message: 'Note not found.' }, { status: 404 });
    return updated;
  },

  updates: () => ['notes'],
});

export const deleteNote = define.function({
  async delete({ services }, id: string) {
    const removed = await services.notes.remove(id);
    if (!removed) return error({ message: 'Note not found.' }, { status: 404 });
    return { removed: true };
  },

  updates: () => ['notes'],
});
