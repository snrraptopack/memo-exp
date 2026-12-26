import { define } from '../define';
import type { Kasa } from '../store/kasa';

/**
 * Tells live readers that a chat changed: everyone reading the chat, and the chat list of each
 * member (their previews, unread counts and ordering).
 */
export async function announceChat(kasa: Kasa, chatId: string, alsoNotify: string[] = []) {
  define.invalidate(['chat', chatId]);
  for (const userId of new Set([...await kasa.memberIds(chatId), ...alsoNotify])) {
    define.invalidate(['inbox', userId]);
  }
}
