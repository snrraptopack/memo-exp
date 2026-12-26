/**
 * What this device remembers between starts: who is using it, the rooms they joined, and how far
 * they have read. It is kept in `localStorage`, which is a file of the app's own on the desktop
 * and a phone.
 */
import type { Person } from '../shared/chat';

/** The person using this device, with the secret that lets it write as them (`server/helpers/identity.ts`). */
export interface Me extends Person {
  readonly secret: string;
}

/** The newest message read in each room, by the room's code. */
export type ReadMarks = Record<string, number>;

const ME = 'me';
const ROOMS = 'rooms';
const READ = 'read';

/** What was saved under `key`, or `otherwise` the first time. */
function read<T>(key: string, otherwise: T): T {
  const saved = localStorage.getItem(key);
  return saved === null ? otherwise : JSON.parse(saved);
}

function save(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value));
}

/** Everything the device remembers. The first time, that is nothing. */
export function remembered(): { me: Me | null; rooms: string[]; read: ReadMarks } {
  return {
    me: read<Me | null>(ME, null),
    rooms: read<string[]>(ROOMS, []),
    read: read<ReadMarks>(READ, {}),
  };
}

export function rememberMe(me: Me): void {
  save(ME, me);
}

export function rememberRooms(rooms: readonly string[]): void {
  save(ROOMS, rooms);
}

export function rememberRead(marks: ReadMarks): void {
  save(READ, marks);
}
