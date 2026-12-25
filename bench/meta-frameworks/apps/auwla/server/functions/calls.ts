import { define } from '../define';
import { NoteInput, noteOf, userOf } from '../work';

export const getUser = define.function({
  async get(_context, id: string) {
    return userOf(id);
  },
});

export const addNote = define.function({
  input: NoteInput,
  async post(_context, { text }) {
    return noteOf(text);
  },
});
