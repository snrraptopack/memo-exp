/** What the server and the app both know about a room: its shape, and its limits. */

/** The longest of each thing a person can write. */
export const MAX_NAME = 24;
export const MAX_ROOM_NAME = 32;
export const MAX_MESSAGE = 1000;

/** What a message can be answered with, in the order they are offered. */
export const REACTIONS = ['❤️', '😂', '🔥', '👏', '😮'] as const;

/** Who a person is: a name and a face, and an id their messages are known by. */
export interface Person {
  readonly id: string;
  readonly name: string;
  readonly face: string;
}

/** How many people answered a message with one emoji, and who. */
export interface Reaction {
  readonly emoji: string;
  readonly people: readonly string[];
}

export interface Message {
  /** Its number in the room: a later message has a higher one. */
  readonly id: number;
  readonly author: Person;
  readonly text: string;
  /** When it was sent, in milliseconds since 1970. */
  readonly sentAt: number;
  readonly reactions: readonly Reaction[];
}

export interface RoomInfo {
  /** What people join the room with, such as `amber-otter-4821`. */
  readonly code: string;
  readonly name: string;
  readonly emoji: string;
}

/** A room as its own page shows it. */
export interface RoomContent extends RoomInfo {
  readonly messages: readonly Message[];
  /** How many people have written in it. */
  readonly people: number;
}

/** A room as the list shows it. */
export interface RoomSummary extends RoomInfo {
  readonly latest: Message | null;
}

/** What people in a room tell each other without it being kept: who is writing. */
export interface TypingSignal {
  readonly id: string;
  readonly name: string;
}
