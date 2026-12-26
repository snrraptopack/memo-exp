import { replyToSocket } from '@auwla/server';
import { define } from '../../define';

// Two kinds of WebSocket rooms carry what doesn't need saving: who is online, and who is typing.

type PresenceEvent =
  | { type: 'online'; userId: string }
  | { type: 'offline'; userId: string; lastSeen: number };

/**
 * Everyone signed in shares one presence room. Each tab says hello when it joins and pings
 * while it stays, which keeps `last_seen` fresh; leaving tells the others.
 */
export const joinPresence = define.function({
  live: () => ['presence'],

  websocket({ state, services }) {
    const me = state.session!.userId;

    return {
      initial: async () => ({ online: await services.kasa.onlineIds() }),

      async message(value: 'hello' | 'ping'): Promise<PresenceEvent | ReturnType<typeof replyToSocket>> {
        await services.kasa.touch(me);
        if (value === 'hello') {
          return { type: 'online', userId: me };
        }
        return replyToSocket({ ok: true });
      },

      async close(): Promise<PresenceEvent> {
        const lastSeen = Date.now();
        await services.kasa.touch(me);
        return { type: 'offline', userId: me, lastSeen };
      },
    };
  },
});

/** A chat's typing room. Members send whether they're typing or recording a voice note. */
export const joinChatRoom = define.function({
  live: (_context, chatId: string) => ['typing', chatId],

  websocket({ state, services }, chatId: string) {
    const me = state.session!.userId;
    let member: Promise<boolean> | null = null;

    function isMember() {
      member ??= services.kasa.membership(chatId, me).then((row) => row !== null);
      return member;
    }

    return {
      initial: () => ({ chatId }),

      async message(activity: 'typing' | 'recording' | 'idle') {
        if (!await isMember() || !['typing', 'recording', 'idle'].includes(activity)) {
          return replyToSocket({ ignored: true });
        }
        return { userId: me, activity };
      },

      close() {
        return { userId: me, activity: 'idle' as const };
      },
    };
  },
});
