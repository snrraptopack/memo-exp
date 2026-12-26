import { error } from '@auwla/server';
import { z } from 'zod';
import { define } from '../../define';
import { announceChat } from '../../helpers/announce';
import { MAX_MESSAGE_LENGTH, REACTIONS, STICKERS } from '../../../shared/chat';

const Message = z.object({
  chatId: z.string(),
  kind: z.enum(['text', 'image', 'voice', 'sticker']),
  text: z.string().max(MAX_MESSAGE_LENGTH, `Keep a message under ${MAX_MESSAGE_LENGTH} characters.`),
  media: z.string().regex(/^[a-z0-9]{20}(\.[a-z0-9]+)?$/).nullable(),
  duration: z.number().min(0).max(60 * 30),
  replyTo: z.string().nullable(),
});

export const sendMessage = define.function({
  input: Message,

  async post({ state, services }, message) {
    const me = state.session!.userId;
    if (await services.kasa.membership(message.chatId, me) === null) {
      return error({ message: 'You’re not in this chat anymore.' }, { status: 403 });
    }

    const text = message.text.trim();
    if (message.kind === 'text' && text === '') {
      return error({ message: 'Write something first.' }, { status: 422 });
    }
    if ((message.kind === 'image' || message.kind === 'voice') && message.media === null) {
      return error({ message: 'The file didn’t upload. Try again.' }, { status: 422 });
    }
    if (message.kind === 'sticker' && !(STICKERS as readonly string[]).includes(text)) {
      return error({ message: 'Unknown sticker.' }, { status: 422 });
    }
    if (message.replyTo !== null) {
      const original = await services.kasa.message(message.replyTo);
      if (original === null || original.chat_id !== message.chatId) {
        return error({ message: 'The message you replied to is gone.' }, { status: 422 });
      }
    }

    const saved = await services.kasa.addMessage({
      chatId: message.chatId,
      senderId: me,
      kind: message.kind,
      text,
      media: message.kind === 'image' || message.kind === 'voice' ? message.media : null,
      duration: message.kind === 'voice' ? message.duration : 0,
      replyTo: message.replyTo,
    });
    await announceChat(services.kasa, message.chatId);
    return saved;
  },
});

/** Finds a message the signed-in person can see. */
async function visibleMessage(services: { kasa: import('../../store/kasa').Kasa }, userId: string, messageId: string) {
  const message = await services.kasa.message(messageId);
  if (message === null || await services.kasa.membership(message.chat_id, userId) === null) {
    return null;
  }
  return message;
}

export const editMessage = define.function({
  async patch({ state, services }, messageId: string, text: string) {
    const message = await visibleMessage(services, state.session!.userId, messageId);
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (message === null || message.sender_id !== state.session!.userId || message.deleted === 1) {
      return error({ message: 'You can only edit your own messages.' }, { status: 403 });
    }
    if (message.kind !== 'text') {
      return error({ message: 'Only text messages can be edited.' }, { status: 422 });
    }
    if (trimmed === '' || trimmed.length > MAX_MESSAGE_LENGTH) {
      return error({ message: 'A message needs some text.' }, { status: 422 });
    }
    await services.kasa.editMessage(messageId, trimmed);
    await announceChat(services.kasa, message.chat_id);
    return { ok: true };
  },
});

export const deleteMessage = define.function({
  async delete({ state, services }, messageId: string) {
    const message = await visibleMessage(services, state.session!.userId, messageId);
    if (message === null || message.sender_id !== state.session!.userId) {
      return error({ message: 'You can only delete your own messages.' }, { status: 403 });
    }
    await services.kasa.deleteMessage(messageId);
    await announceChat(services.kasa, message.chat_id);
    return { ok: true };
  },
});

export const reactToMessage = define.function({
  async post({ state, services }, messageId: string, emoji: string) {
    const message = await visibleMessage(services, state.session!.userId, messageId);
    if (message === null || message.deleted === 1 || message.kind === 'system') {
      return error({ message: 'You can’t react to that.' }, { status: 403 });
    }
    if (!(REACTIONS as readonly string[]).includes(emoji)) {
      return error({ message: 'Unknown reaction.' }, { status: 422 });
    }
    await services.kasa.react(message, state.session!.userId, emoji);
    define.invalidate(['chat', message.chat_id]);
    return { ok: true };
  },
});

export const starMessage = define.function({
  async post({ state, services }, messageId: string) {
    const me = state.session!.userId;
    const message = await visibleMessage(services, me, messageId);
    if (message === null) {
      return error({ message: 'That message is gone.' }, { status: 404 });
    }
    await services.kasa.star(message, me);
    define.invalidate(['chat', message.chat_id]);
    define.invalidate(['starred', me]);
    return { ok: true };
  },
});

/** Sends a copy of a message to other chats. */
export const forwardMessage = define.function({
  async post({ state, services }, messageId: string, chatIds: string[]) {
    const me = state.session!.userId;
    const message = await visibleMessage(services, me, messageId);
    if (message === null || message.deleted === 1 || message.kind === 'system' || message.kind === 'call') {
      return error({ message: 'That message can’t be forwarded.' }, { status: 422 });
    }
    let sent = 0;
    for (const chatId of new Set(chatIds.slice(0, 10))) {
      if (await services.kasa.membership(chatId, me) === null) continue;
      await services.kasa.addMessage({
        chatId,
        senderId: me,
        kind: message.kind,
        text: message.text,
        media: message.media,
        duration: message.duration,
        forwarded: true,
      });
      await announceChat(services.kasa, chatId);
      sent++;
    }
    return { sent };
  },
});

/** The signed-in person's starred messages across all chats. */
export const getStarred = define.function({
  async get({ state, services }) {
    return services.kasa.starred(state.session!.userId);
  },

  live: ({ state }) => ['starred', state.session!.userId],
});
