import { define } from '../define';

type Note = {
  id: number;
  text: string;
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
      const note = { id: list.length + 1, text };
      list.unshift(note);
      return note;
    },
  };
});
