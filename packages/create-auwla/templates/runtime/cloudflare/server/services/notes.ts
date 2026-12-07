import { env } from 'cloudflare:workers';
import { define } from '../define';

type Note = {
  id: string;
  text: string;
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

  return {
    /** Every note, newest first. */
    list,

    /** Adds a note, keeping the newest hundred. */
    async add(text: string) {
      const note = { id: crypto.randomUUID(), text };
      await store.put('notes', JSON.stringify([note, ...await list()].slice(0, 100)));
      return note;
    },
  };
});
