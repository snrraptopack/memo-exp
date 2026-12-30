/** How people, rooms and times look, the same on every screen. */
import type { Message } from '../shared/chat';

/** The faces a person can pick. */
export const FACES = ['🦊', '🐼', '🦁', '🐸', '🐙', '🦉', '🐝', '🦄', '🐢', '🐧', '🐯', '🐨'] as const;

/** The pictures a room can have. */
export const ROOM_EMOJIS = ['💬', '🔥', '🎉', '🌍', '🎮', '🎵', '📚', '⚽', '🍕', '🚀', '🌴', '💼'] as const;

/** The colors behind a face, picked by the person's id so each keeps theirs. */
const COLORS = ['#ffc247', '#ff7a59', '#58d6a0', '#6cb8ff', '#ff8fb1', '#c6e05a'] as const;

/** The color that belongs to the person with this id. */
export function colorOf(id: string): string {
  let total = 0;
  for (const character of id) {
    total = (total * 31 + character.charCodeAt(0)) % 9973;
  }
  return COLORS[total % COLORS.length]!;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The time of day: `09:41`. Written by hand, as a native page has no `Intl`. */
export function clock(time: number): string {
  const date = new Date(time);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** The day: `Today`, `Yesterday`, or `21 Dec`. */
export function day(time: number, now = Date.now()): string {
  const date = new Date(time);
  if (sameDay(time, now)) {
    return 'Today';
  }
  if (sameDay(time, now - 24 * 60 * 60 * 1000)) {
    return 'Yesterday';
  }
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** When something happened, as short as a list needs it: the time today, and the day before that. */
export function shortTime(time: number, now = Date.now()): string {
  return sameDay(time, now) ? clock(time) : day(time, now);
}

function sameDay(first: number, second: number): boolean {
  return new Date(first).toDateString() === new Date(second).toDateString();
}

/** Messages this close together, in milliseconds, read as one turn of talking. */
const SAME_TURN = 5 * 60 * 1000;

/** A message with its place in the conversation. */
export interface Line {
  readonly message: Message;
  /** The day, above the first message of each. */
  readonly day: string | null;
  /** Whether it starts its author's turn, which shows their name. */
  readonly first: boolean;
  /** Whether it ends the turn, which shows their face and the time. */
  readonly last: boolean;
}

/** The messages as a conversation: split into days, and into each person's turns. */
export function conversation(messages: readonly Message[]): Line[] {
  /** Whether `second` carries straight on from `first`. */
  const continues = (first: Message | undefined, second: Message | undefined) => (
    first !== undefined
    && second !== undefined
    && first.author.id === second.author.id
    && second.sentAt - first.sentAt < SAME_TURN
    && sameDay(first.sentAt, second.sentAt)
  );

  return messages.map((message, index) => {
    const previous = messages[index - 1];
    const newDay = previous === undefined || !sameDay(previous.sentAt, message.sentAt);
    return {
      message,
      day: newDay ? day(message.sentAt) : null,
      first: !continues(previous, message),
      last: !continues(message, messages[index + 1]),
    };
  });
}
