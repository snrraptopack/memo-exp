import { error } from '@auwla/server';
import { define } from '#server/define';
import { listNotes, saveNote } from '#server/notes-store';

export const getNotes = define.function({
  // The pane argument gives both previews their own read of the same live key.
  async get(_context, sessionId: string, _pane: 'writer' | 'reader') {
    return listNotes(sessionId);
  },

  live: (_context, sessionId) => ['notes', sessionId],
});

export const addNote = define.function({
  async post(_context, sessionId: string, text: string) {
    if (typeof text !== 'string' || text.trim().length === 0 || text.length > 160) {
      return error({ message: 'Enter a note of 1–160 characters.' }, { status: 422 });
    }

    const note = saveNote(sessionId, text.trim());
    if (note === undefined) {
      return error({ message: 'This demo session ended. Reload to start a new one.' }, { status: 404 });
    }

    return note;
  },

  updates: (_context, sessionId) => ['notes', sessionId],
});
