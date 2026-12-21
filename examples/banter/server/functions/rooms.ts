// Server functions run only on the server. The app imports them from `#server-functions/rooms`,
// where each one is a request to this server: from a browser, and from the native apps alike.
import { error } from '@auwla/server';
import { MAX_MESSAGE, MAX_NAME, MAX_ROOM_NAME, REACTIONS } from '../../shared/chat';
import { define } from '../define';
import { newCode, readCode } from '../helpers/codes';
import { isSecret, publicId } from '../helpers/identity';

const NO_ROOM = { message: 'There is no room with this code.' };
const NO_IDENTITY = { message: 'This device has not joined Banter yet. Start the app again.' };

/** The start of `text`, without cutting an emoji in half. */
function shortened(text: string, length: number): string {
  return [...text.trim()].slice(0, length).join('');
}

/** Give a new device its secret, and the id its messages will carry. */
export const joinBanter = define.function({
  async post() {
    const secret = crypto.randomUUID();
    return { secret, id: await publicId(secret) };
  },
});

/** Make a room, and give its code. */
export const createRoom = define.function({
  async post({ services }, name: string, emoji: string) {
    const title = shortened(name, MAX_ROOM_NAME);
    if (title === '') {
      return error({ message: 'Give the room a name first.' }, { status: 400 });
    }

    // A code that is taken is a one in nine million chance; the next one will do.
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newCode();
      const created = await services.rooms.withCode(code).create({ code, name: title, emoji: shortened(emoji, 2) });
      if (created) {
        return { code };
      }
    }
    return error({ message: 'The room could not be made. Try again.' }, { status: 503 });
  },
});

/** Find the room a person typed the code of. */
export const findRoom = define.function({
  async post({ services }, typed: string) {
    const code = readCode(typed);
    const room = code === undefined ? null : await services.rooms.withCode(code).summary();
    if (room === null) {
      return error(NO_ROOM, { status: 404 });
    }
    return { code: room.code };
  },
});

/** A room and its newest messages. */
export const getRoom = define.function({
  async get({ services }, code: string) {
    const room = await services.rooms.withCode(code).content();
    return room ?? error(NO_ROOM, { status: 404 });
  },

  // Readers stay current: whatever changes this room names the same key.
  live: (_context, code) => ['room', code],
});

/** A room as the list shows it, with its newest message. Null for a room that is gone. */
export const getRoomSummary = define.function({
  async get({ services }, code: string) {
    return await services.rooms.withCode(code).summary();
  },

  live: (_context, code) => ['room', code],
});

export const sendMessage = define.function({
  async post({ services }, code: string, secret: string, name: string, face: string, text: string) {
    if (!isSecret(secret)) {
      return error(NO_IDENTITY, { status: 401 });
    }

    const words = text.trim();
    if (words === '') {
      return error({ message: 'Write something first.' }, { status: 400 });
    }
    if (words.length > MAX_MESSAGE) {
      return error({ message: `Keep it under ${MAX_MESSAGE} letters.` }, { status: 400 });
    }

    const author = {
      id: await publicId(secret),
      name: shortened(name, MAX_NAME) || 'Someone',
      face: shortened(face, 2),
    };
    const outcome = await services.rooms.withCode(code).send(author, words);
    if (outcome === 'no-room') {
      return error(NO_ROOM, { status: 404 });
    }
    if (outcome === 'too-fast') {
      return error({ message: 'Slow down a little, then send again.' }, { status: 429 });
    }
    return { sent: true };
  },

  updates: (_context, code) => ['room', code],
});

/** Answer a message with an emoji, or take the answer back. */
export const reactTo = define.function({
  async post({ services }, code: string, secret: string, messageId: number, emoji: string) {
    if (!isSecret(secret)) {
      return error(NO_IDENTITY, { status: 401 });
    }
    if (!(REACTIONS as readonly string[]).includes(emoji)) {
      return error({ message: 'That is not one of the reactions.' }, { status: 400 });
    }

    const done = await services.rooms.withCode(code).react(await publicId(secret), messageId, emoji);
    if (!done) {
      return error({ message: 'This message is gone.' }, { status: 404 });
    }
    return { done };
  },

  updates: (_context, code) => ['room', code],
});
