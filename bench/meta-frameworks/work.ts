/** What every app answers. `run.ts` copies this file into each one, so that only the framework differs. */
import { z } from 'zod';

export const PAYLOAD = { ok: true, name: 'bench', tags: ['a', 'b', 'c'], nested: { count: 3 } };
export const NoteInput = z.object({ text: z.string().trim().min(1) });

export const userOf = (id: string) => ({ id, name: `User ${id}`, admin: false });
export const noteOf = (text: string) => ({ id: 1, text });
