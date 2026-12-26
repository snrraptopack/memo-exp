// Server functions for Pixel Plaza: room list, room creation, live presence,
// and the canvas WebSocket room.
import { error, replyToSocket } from '@auwla/server';
import {
  GRID,
  PIXEL_COLORS,
  type CanvasSnapshot,
  type CellChange,
  type ClearEvent,
  type ClientMessage,
  type PaintEvent,
} from '../../shared/protocol';
import { define } from '../define';

const CLOSE_GRACE_MS = 2_000;

export const getRooms = define.function({
  async get({ services }) {
    return services.canvas.listRooms();
  },

  live: () => ['rooms'],
  refresh: '5s',
});

export const getPresence = define.function({
  async get({ services }, roomId: string) {
    return services.canvas.painters(roomId);
  },

  live: (_context, roomId: string) => ['presence', roomId],
  // Workers have no shared timer for idle painters, so this live read polls.
  refresh: '10s',
});

export const createRoom = define.function({
  async post({ services }) {
    return services.canvas.createRoom();
  },

  updates: () => ['rooms'],
});

function sanitizeChanges(value: unknown): CellChange[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const changes: CellChange[] = [];
  for (const entry of value.slice(0, GRID * GRID)) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }

    const cell = entry as { index?: unknown; color?: unknown };
    if (
      typeof cell.index !== 'number' ||
      !Number.isInteger(cell.index) ||
      cell.index < 0 ||
      cell.index >= GRID * GRID
    ) {
      continue;
    }

    if (cell.color === null) {
      changes.push({ index: cell.index, color: null });
      continue;
    }

    if (typeof cell.color === 'string' && PIXEL_COLORS.includes(cell.color)) {
      changes.push({ index: cell.index, color: cell.color });
    }
  }

  return changes;
}

export const joinCanvas = define.function({
  live: (_context, roomId: string) => ['canvas', roomId],

  async websocket({ services }, roomId: string) {
    const connected = await services.canvas.connect(roomId);
    if (connected === null) {
      return error({ message: 'That room code is not valid.' }, { status: 400 });
    }
    const id: string = connected;

    const painter = await services.canvas.addPainter(id);
    let lastMessageAt = Date.now();
    let closeTimer: ReturnType<typeof setTimeout> | undefined;

    function announcePresence() {
      define.invalidate(['presence', id]);
    }

    function markAlive() {
      lastMessageAt = Date.now();
      if (closeTimer !== undefined) {
        clearTimeout(closeTimer);
        closeTimer = undefined;
      }
    }

    async function release() {
      await services.canvas.removePainter(id, painter.id);
      announcePresence();
      define.invalidate(['rooms']);
    }

    return {
      async initial(): Promise<CanvasSnapshot> {
        markAlive();
        return {
          type: 'snapshot',
          width: GRID,
          height: GRID,
          pixels: await services.canvas.snapshot(id),
          you: painter.id,
        };
      },

      async message(raw: ClientMessage) {
        markAlive();

        if (typeof raw !== 'object' || raw === null) {
          return replyToSocket({ ok: false, error: 'Send a valid message.' });
        }

        if (raw.type === 'hello') {
          await services.canvas.touchPainter(id, painter, typeof raw.name === 'string' ? raw.name : '');
          announcePresence();
          define.invalidate(['rooms']);
          return replyToSocket({ ok: true });
        }

        if (raw.type === 'ping') {
          await services.canvas.touchPainter(id, painter);
          if ((await services.canvas.prunePainters(id)) > 0) {
            announcePresence();
          }
          return replyToSocket({ ok: true });
        }

        if (raw.type === 'paint') {
          await services.canvas.touchPainter(id, painter);
          const changes = sanitizeChanges(raw.changes);
          if (changes.length === 0) {
            return replyToSocket({ ok: false, error: 'No valid pixels in that stroke.' });
          }

          await services.canvas.paint(id, changes);
          return { type: 'paint', changes } satisfies PaintEvent;
        }

        if (raw.type === 'clear') {
          await services.canvas.clear(id);
          define.invalidate(['rooms']);
          return { type: 'clear' } satisfies ClearEvent;
        }

        return replyToSocket({ ok: false, error: 'Unknown message type.' });
      },

      close() {
        // Auwla also calls close once right after the first snapshot. Wait a
        // moment: a real client sends hello straight away and cancels this timer.
        const closingAt = Date.now();
        if (closeTimer !== undefined) {
          clearTimeout(closeTimer);
        }

        closeTimer = setTimeout(() => {
          closeTimer = undefined;
          if (lastMessageAt > closingAt) {
            return;
          }
          void release().catch((cause) => {
            console.error('[pixel-plaza] Could not release painter', cause);
          });
        }, CLOSE_GRACE_MS);
      },
    };
  },
});
