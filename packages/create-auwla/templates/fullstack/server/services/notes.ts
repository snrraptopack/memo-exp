import { define } from '../define';

export type Note = {
  id: string;
  text: string;
  done: boolean;
};

/**
 * The notes, as a service: created the first time a request needs it, and read by server
 * functions as `context.services.notes`. They are kept in memory, so the list starts empty when
 * the server starts. Return your database client from here when you have one.
 */
export const notes = define.service('notes', () => {
  const list: Note[] = [];

  return {
    /** Every note, newest first. */
    list() {
      return list;
    },

    add(text: string) {
      const note: Note = { id: crypto.randomUUID(), text, done: false };
      list.unshift(note);
      return note;
    },

    toggle(id: string) {
      const note = list.find((item) => item.id === id);
      if (note === undefined) return null;
      note.done = !note.done;
      return note;
    },

    remove(id: string) {
      const index = list.findIndex((item) => item.id === id);
      if (index === -1) return false;
      list.splice(index, 1);
      return true;
    },
  };
});
