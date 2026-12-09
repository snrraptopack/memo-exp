import { env } from 'cloudflare:workers';
import { define } from '../define';

export type Note = {
  id: string;
  text: string;
  done: boolean;
};

/**
 * The notes, as a service read by server functions as `context.services.notes`. They are kept as
 * one JSON list under the key `notes` in the NOTES KV namespace (cloudflare.config.ts). `env` is the
 * Worker's bindings, typed by `npm run cf-typegen`; in a server function the same bindings are
 * `context.platform.env`.
 */
export const notes = define.service('notes', () => {
  const store = env.NOTES;

  async function list(): Promise<Note[]> {
    return await store.get<Note[]>('notes', 'json') ?? [];
  }

  async function save(next: Note[]): Promise<void> {
    await store.put('notes', JSON.stringify(next.slice(0, 100)));
  }

  return {
    /** Every note, newest first. */
    list,

    /** Adds a note, keeping the newest hundred. */
    async add(text: string) {
      const note: Note = { id: crypto.randomUUID(), text, done: false };
      await save([note, ...await list()]);
      return note;
    },

    async toggle(id: string) {
      const current = await list();
      const updated = current.map((item) => item.id === id ? { ...item, done: !item.done } : item);
      const target = updated.find((item) => item.id === id) ?? null;
      if (target !== null) await save(updated);
      return target;
    },

    async remove(id: string) {
      const current = await list();
      const next = current.filter((item) => item.id !== id);
      if (next.length === current.length) return false;
      await save(next);
      return true;
    },
  };
});
