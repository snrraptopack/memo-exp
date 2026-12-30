// Who is writing right now. It is passed between the people in a room and never kept, so it goes
// over a WebSocket of its own and not through the room's database.
import { MAX_NAME, type TypingSignal } from '../../shared/chat';
import { define } from '../define';

export const joinTyping = define.function({
  websocket(_context, _code: string) {
    return {
      /** Nobody is known to be writing when someone joins. */
      initial: (): TypingSignal | null => null,

      /** What one person sends goes to everyone in the room. */
      message(signal: TypingSignal): TypingSignal {
        return {
          id: String(signal?.id ?? '').slice(0, 16),
          name: [...String(signal?.name ?? '')].slice(0, MAX_NAME).join(''),
        };
      },
    };
  },

  live: (_context, code) => ['typing', code],
});
