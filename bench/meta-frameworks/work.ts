/** What every app answers. `run.ts` copies this file into each one, so that only the framework differs. */
import { z } from 'zod';

export const PAYLOAD = { ok: true, name: 'bench', tags: ['a', 'b', 'c'], nested: { count: 3 } };
export const NoteInput = z.object({ text: z.string().trim().min(1) });

export const userOf = (id: string) => ({ id, name: `User ${id}`, admin: false });
export const noteOf = (text: string) => ({ id: 1, text });

const WORDS = ['Blue', 'River', 'Night', 'Paper', 'Golden', 'Slow', 'Harbour', 'Rain', 'Market', 'Lantern'];
const TRACKS = Array.from({ length: 50 }, (_, index) => ({
  id: index + 1,
  title: `${WORDS[index % 10]} ${WORDS[(index * 3 + 1) % 10]} ${index + 1}`,
  artist: `Artist ${(index * 7) % 12}`,
}));

/** What the record page shows. `serial` is new for each request, so an answer that was kept is noticed. */
export const recordOf = (slug: string) => ({
  slug,
  serial: crypto.randomUUID() as string,
  next: slug === 'one' ? 'two' : 'one',
  tracks: TRACKS,
});
export type RecordData = ReturnType<typeof recordOf>;
