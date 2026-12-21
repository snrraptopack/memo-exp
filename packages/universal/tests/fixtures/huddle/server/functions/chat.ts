// Server functions run only on the server. The app imports them from `#server-functions/chat`,
// where each one is a request to this server: from a browser, and from the desktop and phone
// apps alike.
import { error } from '@auwla/server';
import { define } from '../define';

/** The longest message the server takes. */
const MAX_LENGTH = 500;

/** Every channel, with its newest message. */
export const getChannels = define.function({
  async get({ services }) {
    return services.chat.channels();
  },

  // Readers stay current: a message sent to any channel refreshes the list (`sendMessage`).
  live: () => ['channels'],
});

/** One channel and its messages. */
export const getChannel = define.function({
  async get({ services }, id: string) {
    const channel = services.chat.channel(id);
    if (channel === undefined) {
      return error({ message: `There is no #${id} channel.` }, { status: 404 });
    }

    return { channel, messages: services.chat.messages(id) };
  },

  // Under the list's key: a message to this channel refreshes this channel and the list, and
  // leaves the other channels' readers alone.
  live: (_context, id) => ['channels', id],
});

/** Send a message to a channel, as `author`. */
export const sendMessage = define.function({
  async post({ services }, channelId: string, author: string, text: string) {
    const name = author.trim();
    const words = text.trim();

    if (services.chat.channel(channelId) === undefined) {
      return error({ message: `There is no #${channelId} channel.` }, { status: 404 });
    }
    if (name === '') {
      return error({ message: 'Pick a name to post as first.' }, { status: 400 });
    }
    if (words === '') {
      return error({ message: 'Write something first.' }, { status: 400 });
    }
    if (words.length > MAX_LENGTH) {
      return error({ message: `Keep it under ${MAX_LENGTH} characters.` }, { status: 400 });
    }

    return services.chat.send(channelId, name, words);
  },

  updates: (_context, channelId) => ['channels', channelId],
});
