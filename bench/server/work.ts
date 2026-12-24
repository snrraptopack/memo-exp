/** What every server measured does and answers, so that only the framework differs. */
import { z } from 'zod';
import type { LoadRequest } from './load';

export const TEXT = 'Hello from the server';
export const PAYLOAD = { ok: true, name: 'auwla', tags: ['a', 'b', 'c'], nested: { count: 3 } };
export const userOf = (id: string) => ({ id, name: `User ${id}`, admin: false });
export const noteOf = (text: string) => ({ id: 1, text });
export const NoteInput = z.object({ text: z.string().trim().min(1) });

export interface Scenario {
  readonly name: string;
  readonly request: LoadRequest;
  /** A server function's request for the same work; Auwla only. */
  readonly asFunction?: LoadRequest;
  readonly expected: string;
}

const NOTE = JSON.stringify({ text: ' Buy milk ' });

export const SCENARIOS: readonly Scenario[] = [
  { name: 'text', request: { method: 'GET', path: '/text' }, expected: TEXT },
  { name: 'json', request: { method: 'GET', path: '/json' }, expected: JSON.stringify(PAYLOAD) },
  {
    name: 'param',
    request: { method: 'GET', path: '/users/42' },
    asFunction: { method: 'GET', path: '/_fn/bench/getUser?id=42' },
    expected: JSON.stringify(userOf('42')),
  },
  {
    name: 'middleware',
    request: { method: 'GET', path: '/private', headers: { 'x-user': 'ada' } },
    asFunction: { method: 'GET', path: '/_fn/bench/getPrivate', headers: { 'x-user': 'ada' } },
    expected: JSON.stringify({ user: 'ada' }),
  },
  {
    name: 'validated write',
    request: { method: 'POST', path: '/notes', body: NOTE },
    asFunction: { method: 'POST', path: '/_fn/bench/addNote', body: NOTE },
    expected: JSON.stringify(noteOf('Buy milk')),
  },
];
