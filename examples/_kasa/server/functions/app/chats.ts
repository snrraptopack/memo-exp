import { error } from '@auwla/server';
import { z } from 'zod';
import { define } from '../../define';
import { announceChat } from '../../helpers/announce';
import { PAGE_SIZE } from '../../store/kasa';
import { AVATAR_COLORS, MAX_ABOUT_LENGTH, MAX_GROUP_MEMBERS, MAX_NAME_LENGTH, cleanLine } from '../../../shared/chat';

/** The signed-in person's chats, pinned first, then by latest activity. */
export const getInbox = define.function({
  async get({ state, services }) {
    return services.kasa.inbox(state.session!.userId);
  },

  live: ({ state }) => ['inbox', state.session!.userId],
});

/** One chat with its members and latest messages. `pages` loads older messages. */
export const getChat = define.function({
  async get({ state, services }, chatId: string, pages: number) {
    const size = PAGE_SIZE * Math.min(20, Math.max(1, Math.floor(pages)));
    const chat = await services.kasa.chatView(chatId, state.session!.userId, size);
    if (chat === null) {
      return error({ message: 'This chat doesn’t exist, or you’re not in it.' }, { status: 404 });
    }
    return chat;
  },

  live: (_context, chatId) => ['chat', chatId],
});

/** Opens (or creates) the direct chat with someone and returns its id. */
export const openDirect = define.function({
  async post({ state, services }, userId: string) {
    if (await services.kasa.userRow(userId) === null) {
      return error({ message: 'That person doesn’t exist.' }, { status: 404 });
    }
    const chatId = await services.kasa.openDirect(state.session!.userId, userId);
    define.invalidate(['inbox', state.session!.userId]);
    return { chatId };
  },
});

const GroupFields = z.object({
  name: z.string().transform(cleanLine).pipe(
    z.string().min(1, 'Give the group a name.').max(MAX_NAME_LENGTH, `Keep the name under ${MAX_NAME_LENGTH} characters.`),
  ),
  description: z.string().transform((text) => text.trim()).pipe(z.string().max(MAX_ABOUT_LENGTH)),
  color: z.enum(AVATAR_COLORS),
});

export const createGroup = define.function({
  input: GroupFields.extend({
    members: z.array(z.string()).min(1, 'Add at least one person.').max(MAX_GROUP_MEMBERS - 1),
  }),

  async post({ state, services }, fields) {
    const me = state.session!.userId;
    const known = await services.kasa.usersByIds(fields.members);
    const members = fields.members.filter((id) => id !== me && known(id).handle !== 'deleted');
    if (members.length === 0) {
      return error({ message: 'Add at least one person.' }, { status: 422 });
    }
    const group = await services.kasa.createGroup(me, { ...fields, members });
    const creator = await services.kasa.user(me);
    await services.kasa.addMessage({ chatId: group.id, senderId: me, kind: 'system', text: `${creator.name} created “${fields.name}”` });
    await announceChat(services.kasa, group.id);
    return { chatId: group.id };
  },
});

/** Checks that the signed-in person may change a group. */
async function adminOf(context: { state: { session?: { userId: string } }; services: { kasa: import('../../store/kasa').Kasa } }, chatId: string) {
  const chat = await context.services.kasa.chat(chatId);
  const member = await context.services.kasa.membership(chatId, context.state.session!.userId);
  if (chat === null || chat.kind !== 'group' || member === null) {
    return error({ message: 'This group doesn’t exist, or you’re not in it.' }, { status: 404 });
  }
  if (member.role !== 'admin') {
    return error({ message: 'Only group admins can do that.' }, { status: 403 });
  }
  return null;
}

export const updateGroup = define.function({
  input: GroupFields.extend({ chatId: z.string() }),

  async post(context, { chatId, ...fields }) {
    const refused = await adminOf(context, chatId);
    if (refused !== null) return refused;
    await context.services.kasa.updateGroup(chatId, fields);
    const me = await context.services.kasa.user(context.state.session!.userId);
    await context.services.kasa.addMessage({ chatId, senderId: me.id, kind: 'system', text: `${me.name} updated the group info` });
    await announceChat(context.services.kasa, chatId);
    return { ok: true };
  },
});

export const addMembers = define.function({
  async post(context, chatId: string, userIds: string[]) {
    const refused = await adminOf(context, chatId);
    if (refused !== null) return refused;
    const kasa = context.services.kasa;
    const current = await kasa.memberIds(chatId);
    const userOf = await kasa.usersByIds(userIds);
    const adding = [...new Set(userIds)].filter((id) => !current.includes(id) && userOf(id).handle !== 'deleted');
    if (current.length + adding.length > MAX_GROUP_MEMBERS) {
      return error({ message: `A group can have up to ${MAX_GROUP_MEMBERS} people.` }, { status: 422 });
    }
    if (adding.length === 0) {
      return { added: 0 };
    }
    await kasa.addMembers(chatId, adding);
    const me = await kasa.user(context.state.session!.userId);
    await kasa.addMessage({
      chatId,
      senderId: me.id,
      kind: 'system',
      text: `${me.name} added ${adding.map((id) => userOf(id).name).join(', ')}`,
    });
    await announceChat(kasa, chatId);
    return { added: adding.length };
  },
});

export const removeMember = define.function({
  async post(context, chatId: string, userId: string) {
    const refused = await adminOf(context, chatId);
    if (refused !== null) return refused;
    const kasa = context.services.kasa;
    if (await kasa.membership(chatId, userId) === null) {
      return { removed: false };
    }
    const [me, them] = [await kasa.user(context.state.session!.userId), await kasa.user(userId)];
    await kasa.removeMember(chatId, userId);
    await kasa.addMessage({ chatId, senderId: me.id, kind: 'system', text: `${me.name} removed ${them.name}` });
    await announceChat(kasa, chatId, [userId]);
    return { removed: true };
  },
});

export const setAdmin = define.function({
  async post(context, chatId: string, userId: string, admin: boolean) {
    const refused = await adminOf(context, chatId);
    if (refused !== null) return refused;
    await context.services.kasa.setRole(chatId, userId, admin ? 'admin' : 'member');
    await announceChat(context.services.kasa, chatId);
    return { ok: true };
  },
});

export const leaveGroup = define.function({
  async post({ state, services }, chatId: string) {
    const chat = await services.kasa.chat(chatId);
    const me = state.session!.userId;
    if (chat === null || chat.kind !== 'group' || await services.kasa.membership(chatId, me) === null) {
      return error({ message: 'You’re not in this group.' }, { status: 404 });
    }
    const user = await services.kasa.user(me);
    await services.kasa.removeMember(chatId, me);
    await services.kasa.addMessage({ chatId, senderId: me, kind: 'system', text: `${user.name} left` });
    await announceChat(services.kasa, chatId, [me]);
    return { left: true };
  },
});

/** Pins, mutes or clears a chat for the signed-in person only. */
export const setChatOption = define.function({
  async post({ state, services }, chatId: string, option: 'pinned' | 'muted' | 'cleared', on: boolean) {
    const me = state.session!.userId;
    if (await services.kasa.membership(chatId, me) === null) {
      return error({ message: 'You’re not in this chat.' }, { status: 404 });
    }
    if (option === 'cleared') {
      await services.kasa.clearHistory(chatId, me);
      define.invalidate(['chat', chatId]);
    } else if (option === 'pinned' || option === 'muted') {
      await services.kasa.setFlag(chatId, me, option, on);
      define.invalidate(['chat', chatId]);
    } else {
      return error({ message: 'Unknown option.' }, { status: 400 });
    }
    define.invalidate(['inbox', me]);
    return { ok: true };
  },
});

/** Marks a chat read. Senders see their ticks turn blue. */
export const markRead = define.function({
  async post({ state, services }, chatId: string) {
    const changed = await services.kasa.markRead(chatId, state.session!.userId);
    if (changed) {
      await announceChat(services.kasa, chatId);
    }
    return { changed };
  },
});

/** Text search across the signed-in person's chats. */
export const searchMessages = define.function({
  async get({ state, services }, query: string) {
    const text = query.trim();
    if (text.length < 2) {
      return [];
    }
    return services.kasa.search(state.session!.userId, text.slice(0, 100));
  },
});
