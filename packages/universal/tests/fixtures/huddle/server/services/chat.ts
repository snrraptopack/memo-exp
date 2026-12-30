import { define } from '../define';

/** A channel: a room the team talks in. */
export type Channel = {
  id: string;
  name: string;
  topic: string;
};

/** One message in a channel. */
export type Message = {
  id: number;
  channelId: string;
  author: string;
  text: string;
  /** When it was sent, in milliseconds since 1970. */
  sentAt: number;
};

/** A channel as the list shows it: with its newest message and how many there are. */
export type ChannelSummary = Channel & {
  count: number;
  latest: Message | null;
};

/** The channels every server starts with. */
const CHANNELS: Channel[] = [
  { id: 'general', name: 'general', topic: 'Anything the whole team should see' },
  { id: 'design', name: 'design', topic: 'Screens, colors and the odd font debate' },
  { id: 'launch', name: 'launch', topic: 'Getting Huddle out the door' },
];

/** A few messages, so a new server does not start silent. Their times are minutes ago. */
const FIRST_MESSAGES: Omit<Message, 'id' | 'sentAt'>[] = [
  { channelId: 'general', author: 'Ama', text: 'Morning all! Standup moved to 10.' },
  { channelId: 'general', author: 'Kojo', text: 'Thanks, see you there.' },
  { channelId: 'design', author: 'Esi', text: 'New channel icons are in the shared folder.' },
  { channelId: 'launch', author: 'Yaw', text: 'Release notes draft is ready for a read.' },
];

/**
 * The team's channels and messages, as a service: made the first time a request needs it, and
 * read by the server functions as `context.services.chat`. Everything is kept in memory, so the
 * server starts with the channels and messages above each time.
 */
export const chat = define.service('chat', () => {
  const messages: Message[] = [];
  let lastId = 0;

  const started = Date.now();
  FIRST_MESSAGES.forEach((message, index) => {
    messages.push({ ...message, id: ++lastId, sentAt: started - (FIRST_MESSAGES.length - index) * 60_000 });
  });

  return {
    /** Every channel, with its newest message and its message count. */
    channels(): ChannelSummary[] {
      return CHANNELS.map((channel) => {
        const own = messages.filter((message) => message.channelId === channel.id);
        return { ...channel, count: own.length, latest: own.at(-1) ?? null };
      });
    },

    /** One channel, or undefined when there is none with this id. */
    channel(id: string): Channel | undefined {
      return CHANNELS.find((channel) => channel.id === id);
    },

    /** A channel's messages, oldest first. */
    messages(channelId: string): Message[] {
      return messages.filter((message) => message.channelId === channelId);
    },

    /** Add a message to a channel, and return it. */
    send(channelId: string, author: string, text: string): Message {
      const message = { id: ++lastId, channelId, author, text, sentAt: Date.now() };
      messages.push(message);
      return message;
    },
  };
});
