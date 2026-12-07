import { env } from 'cloudflare:workers';
import type { ChannelId } from '../../shared/chat';
import { define } from '../define';

export const rooms = define.service('rooms', () => {
  return {
    forChannel(id: ChannelId) {
      return env.CHAT_ROOMS.getByName(id);
    },
  };
});
