import { error } from '@auwla/server';
import { channelFor } from '../../shared/chat';
import { define } from '../define';
import { validateMessage } from '../helpers/message';

export const getGuest = define.function({
  async get({ state }) {
    const id = state.guestId ?? '';
    return { id, name: `Guest ${id.slice(0, 4).toUpperCase()}` };
  },
});

export const getMessages = define.function({
  async get({ services }, room: string) {
    const channel = channelFor(room);
    if (channel === undefined) {
      return error({ message: 'This channel does not exist.' }, { status: 404 });
    }

    return services.rooms.forChannel(channel.id).recent();
  },
  live: (_context, room) => ['messages', room],
});

export const sendMessage = define.function({
  async post({ services, state }, room: string, name: string, text: string, nonce: string) {
    const channel = channelFor(room);
    if (channel === undefined) {
      return error({ message: 'This channel does not exist.' }, { status: 404 });
    }
    if (state.guestId === undefined) {
      return error({ message: 'Reload the chat to restore your guest session.' }, { status: 401 });
    }

    const validated = validateMessage(state.guestId, name, text, nonce);
    if ('error' in validated) {
      return error({ message: validated.error }, { status: 422 });
    }

    const result = await services.rooms.forChannel(channel.id).append(validated.draft);
    if ('limited' in result) {
      return error({ message: 'You’re sending quickly. Wait a few seconds and try again.' }, { status: 429 });
    }

    return result.message;
  },
  updates: (_context, room) => ['messages', room],
});
