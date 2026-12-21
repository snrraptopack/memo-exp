/**
 * What this device remembers between starts: who is using it, the rooms they joined, and how far
 * they have read. It is kept with `storage`: in a browser's `localStorage`, and in a file of the
 * app's own on the desktop and a phone.
 */
import { storage } from '@auwla/universal/storage';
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

/** Everything the device remembers. The first time, that is nothing. */
export function remembered(): { me: Me | null; rooms: string[]; read: ReadMarks } {
  return {
    me: storage.get<Me | null>(ME, null),
    rooms: storage.get<string[]>(ROOMS, []),
    read: storage.get<ReadMarks>(READ, {}),
  };
}

export function rememberMe(me: Me): void {
  storage.set(ME, me);
}

export function rememberRooms(rooms: readonly string[]): void {
  storage.set(ROOMS, [...rooms]);
}

export function rememberRead(read: ReadMarks): void {
  storage.set(READ, { ...read });
}
