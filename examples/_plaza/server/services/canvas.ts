import { env } from 'cloudflare:workers';
import { define } from '../define';
import {
  GRID,
  countPainted,
  makeRoomCode,
  normalizeRoomId,
  type CellChange,
  type Painter,
  type RoomSummary,
} from '../../shared/protocol';

const CELL_COUNT = GRID * GRID;
const LOBBY_ID = 'lobby';
const PAINTER_IDLE_MS = 45_000;
const PAINTER_COLORS = [
  '#ef476f',
  '#f08a5d',
  '#ffd166',
  '#06d6a0',
  '#118ab2',
  '#3b5dc9',
  '#7b2cbf',
  '#c77dff',
  '#e84a8a',
  '#2a9d8f',
];

type RoomRow = {
  id: string;
  pixels: string;
  createdAt: number;
  lastActive: number;
};

type PainterRow = {
  id: string;
  name: string;
  color: string;
};

type SeededRoom = {
  id: string;
  pixels: (string | null)[];
};

function emptyPixels(): (string | null)[] {
  return new Array<string | null>(CELL_COUNT).fill(null);
}

function setPixel(pixels: (string | null)[], x: number, y: number, color: string) {
  if (x < 0 || x >= GRID || y < 0 || y >= GRID) {
    return;
  }
  pixels[y * GRID + x] = color;
}

function fillRect(
  pixels: (string | null)[],
  x: number,
  y: number,
  width: number,
  height: number,
  color: string,
) {
  for (let dy = 0; dy < height; dy++) {
    for (let dx = 0; dx < width; dx++) {
      setPixel(pixels, x + dx, y + dy, color);
    }
  }
}

function seedPattern(
  pixels: (string | null)[],
  pattern: readonly string[],
  x0: number,
  y0: number,
  scale: number,
  colors: Record<string, string>,
) {
  for (let row = 0; row < pattern.length; row++) {
    const line = pattern[row];
    for (let column = 0; column < line.length; column++) {
      const color = colors[line[column]];
      if (color === undefined) {
        continue;
      }
      fillRect(pixels, x0 + column * scale, y0 + row * scale, scale, scale, color);
    }
  }
}

/** Turn the stored JSON column back into a full grid of cells. */
function parsePixels(raw: string): (string | null)[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return emptyPixels();
    }

    const pixels = emptyPixels();
    for (let index = 0; index < CELL_COUNT; index++) {
      const value = parsed[index];
      if (typeof value === 'string') {
        pixels[index] = value;
      }
    }
    return pixels;
  } catch {
    return emptyPixels();
  }
}

function seedLobbyPixels(): (string | null)[] {
  const pixels = emptyPixels();
  const heart = [
    '..XX...XX..',
    '.XHXX.XXXX.',
    '.XHXXXXXXX.',
    '.XXXXXXXXX.',
    '..XXXXXXX..',
    '...XXXXX...',
    '....XXX....',
    '.....X.....',
  ];
  seedPattern(pixels, heart, 5, 8, 2, {
    X: '#ef476f',
    H: '#ffd6e0',
  });
  return pixels;
}

function seedSunsetPixels(): (string | null)[] {
  const pixels = emptyPixels();
  const bands: Array<[number, number, string]> = [
    [0, 6, '#29366f'],
    [6, 11, '#7b2cbf'],
    [11, 15, '#b13e53'],
    [15, 19, '#ef7d57'],
    [19, 22, '#ffcd75'],
    [22, 26, '#3b5dc9'],
    [26, GRID, '#29366f'],
  ];

  for (const [start, end, color] of bands) {
    fillRect(pixels, 0, start, GRID, end - start, color);
  }

  for (let y = 9; y < 24; y++) {
    for (let x = 8; x < 25; x++) {
      const distance = (x - 16) * (x - 16) + (y - 16) * (y - 16);
      if (distance <= 36) {
        setPixel(pixels, x, y, distance <= 12 ? '#fff3b0' : '#ffd166');
      }
    }
  }

  const reflections: Array<[number, number, string]> = [
    [24, 5, '#ffcd75'],
    [27, 3, '#ef7d57'],
    [30, 2, '#ffcd75'],
  ];
  for (const [y, halfWidth, color] of reflections) {
    for (let x = 16 - halfWidth; x < 16 + halfWidth; x++) {
      setPixel(pixels, x, y, color);
    }
  }
  return pixels;
}

function seedInvaderPixels(): (string | null)[] {
  const pixels = emptyPixels();
  fillRect(pixels, 0, 0, GRID, GRID, '#1a1c2c');
  const invader = [
    '..X.....X..',
    '...X...X...',
    '..XXXXXXX..',
    '.XX.XXX.XX.',
    'XXXXXXXXXXX',
    'X.XXXXXXX.X',
    'X.X.....X.X',
    '...XX.XX...',
  ];
  seedPattern(pixels, invader, 5, 8, 2, {
    X: '#a7f070',
  });
  return pixels;
}

const SEEDED_ROOMS: SeededRoom[] = [
  { id: LOBBY_ID, pixels: seedLobbyPixels() },
  { id: 'SUNSET', pixels: seedSunsetPixels() },
  { id: 'INVDR', pixels: seedInvaderPixels() },
];

/**
 * Shared canvases, kept in the Worker's D1 database (DB binding in
 * cloudflare.config.ts). Lobby and two gallery rooms start with pixel art so
 * the first visit has something to see.
 */
export const canvas = define.service('canvas', () => {
  const db = env.DB;
  let readyPromise: Promise<void> | undefined;

  /** Create the tables and seed rooms once per Worker isolate. */
  function ready(): Promise<void> {
    if (readyPromise === undefined) {
      readyPromise = initialize().catch((cause) => {
        readyPromise = undefined;
        throw cause;
      });
    }
    return readyPromise;
  }

  async function initialize(): Promise<void> {
    const now = Date.now();
    const statements = [
      db.prepare(
        'CREATE TABLE IF NOT EXISTS rooms ('
        + 'id TEXT PRIMARY KEY, pixels TEXT NOT NULL, created_at INTEGER NOT NULL, last_active INTEGER NOT NULL)',
      ),
      db.prepare(
        'CREATE TABLE IF NOT EXISTS painters ('
        + 'id TEXT PRIMARY KEY, room_id TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL, last_seen INTEGER NOT NULL)',
      ),
      db.prepare('CREATE INDEX IF NOT EXISTS painters_room ON painters (room_id, last_seen)'),
    ];

    for (const room of SEEDED_ROOMS) {
      statements.push(
        db.prepare('INSERT OR IGNORE INTO rooms (id, pixels, created_at, last_active) VALUES (?, ?, ?, ?)')
          .bind(room.id, JSON.stringify(room.pixels), now, now),
      );
    }

    await db.batch(statements);
  }

  async function ensureRoom(id: string): Promise<void> {
    const now = Date.now();
    await db
      .prepare('INSERT OR IGNORE INTO rooms (id, pixels, created_at, last_active) VALUES (?, ?, ?, ?)')
      .bind(id, JSON.stringify(emptyPixels()), now, now)
      .run();
  }

  async function pruneIdlePainters(): Promise<void> {
    const cutoff = Date.now() - PAINTER_IDLE_MS;
    await db.prepare('DELETE FROM painters WHERE last_seen < ?').bind(cutoff).run();
  }

  function toPainter(row: PainterRow): Painter {
    return { id: row.id, name: row.name, color: row.color };
  }

  return {
    async createRoom(): Promise<RoomSummary> {
      await ready();
      const now = Date.now();

      for (let attempt = 0; attempt < 100; attempt++) {
        const candidate = makeRoomCode();
        const result = await db
          .prepare('INSERT OR IGNORE INTO rooms (id, pixels, created_at, last_active) VALUES (?, ?, ?, ?)')
          .bind(candidate, JSON.stringify(emptyPixels()), now, now)
          .run();
        if ((result.meta.changes ?? 0) > 0) {
          return {
            id: candidate,
            pixelCount: 0,
            painterCount: 0,
            updatedAt: now,
            createdAt: now,
          };
        }
      }

      throw new Error('Could not make a new room code.');
    },

    async listRooms(): Promise<RoomSummary[]> {
      await ready();
      await pruneIdlePainters();

      const { results: roomRows } = await db
        .prepare(
          'SELECT id, pixels, created_at AS createdAt, last_active AS lastActive '
          + 'FROM rooms WHERE id != ?',
        )
        .bind(LOBBY_ID)
        .all<RoomRow>();
      const { results: painterRows } = await db
        .prepare('SELECT room_id AS roomId, COUNT(*) AS count FROM painters GROUP BY room_id')
        .all<{ roomId: string; count: number }>();

      const painterCounts = new Map<string, number>();
      for (const row of painterRows) {
        painterCounts.set(row.roomId, row.count);
      }

      const list: RoomSummary[] = [];
      for (const row of roomRows) {
        const summary: RoomSummary = {
          id: row.id,
          pixelCount: countPainted(parsePixels(row.pixels)),
          painterCount: painterCounts.get(row.id) ?? 0,
          updatedAt: row.lastActive,
          createdAt: row.createdAt,
        };
        if (summary.pixelCount === 0 && summary.painterCount === 0) {
          continue;
        }
        list.push(summary);
      }

      list.sort((a, b) => b.updatedAt - a.updatedAt);
      return list.slice(0, 8);
    },

    /** Make sure a room exists, and return its canonical id. */
    async connect(rawId: string): Promise<string | null> {
      const id = normalizeRoomId(rawId);
      if (id === null) {
        return null;
      }
      await ready();
      await ensureRoom(id);
      return id;
    },

    async snapshot(roomId: string): Promise<(string | null)[]> {
      await ready();
      const row = await db
        .prepare('SELECT pixels FROM rooms WHERE id = ?')
        .bind(roomId)
        .first<{ pixels: string }>();
      return row === null ? emptyPixels() : parsePixels(row.pixels);
    },

    async painters(roomId: string): Promise<Painter[]> {
      await ready();
      const cutoff = Date.now() - PAINTER_IDLE_MS;
      await db
        .prepare('DELETE FROM painters WHERE room_id = ? AND last_seen < ?')
        .bind(roomId, cutoff)
        .run();
      const { results } = await db
        .prepare('SELECT id, name, color FROM painters WHERE room_id = ? ORDER BY last_seen ASC')
        .bind(roomId)
        .all<PainterRow>();
      return results.map(toPainter);
    },

    async addPainter(roomId: string): Promise<Painter> {
      await ready();
      await ensureRoom(roomId);
      await pruneIdlePainters();

      const now = Date.now();
      const countRow = await db
        .prepare('SELECT COUNT(*) AS count FROM painters WHERE room_id = ?')
        .bind(roomId)
        .first<{ count: number }>();
      const count = countRow?.count ?? 0;
      const painter: Painter = {
        id: crypto.randomUUID(),
        name: 'Guest',
        color: PAINTER_COLORS[count % PAINTER_COLORS.length],
      };

      await db.batch([
        db
          .prepare('INSERT INTO painters (id, room_id, name, color, last_seen) VALUES (?, ?, ?, ?, ?)')
          .bind(painter.id, roomId, painter.name, painter.color, now),
        db.prepare('UPDATE rooms SET last_active = ? WHERE id = ?').bind(now, roomId),
      ]);
      return painter;
    },

    /**
     * Refresh a painter's heartbeat and name. A socket that hit cleanup early is
     * added back on its next message, so a live connection always has a painter.
     */
    async touchPainter(roomId: string, painter: Painter, rawName?: string): Promise<void> {
      await ready();
      let name = painter.name;
      if (rawName !== undefined) {
        const cleaned = rawName.replace(/\s+/g, ' ').trim().slice(0, 20);
        name = cleaned === '' ? 'Guest' : cleaned;
      }

      const now = Date.now();
      await db.batch([
        db
          .prepare(
            'INSERT INTO painters (id, room_id, name, color, last_seen) VALUES (?, ?, ?, ?, ?) '
            + 'ON CONFLICT(id) DO UPDATE SET room_id = excluded.room_id, name = excluded.name, '
            + 'color = excluded.color, last_seen = excluded.last_seen',
          )
          .bind(painter.id, roomId, name, painter.color, now),
        db.prepare('UPDATE rooms SET last_active = ? WHERE id = ?').bind(now, roomId),
      ]);
      painter.name = name;
    },

    /** Remove painters whose tab stopped sending heartbeats. */
    async prunePainters(roomId: string): Promise<number> {
      await ready();
      const cutoff = Date.now() - PAINTER_IDLE_MS;
      const result = await db
        .prepare('DELETE FROM painters WHERE room_id = ? AND last_seen < ?')
        .bind(roomId, cutoff)
        .run();
      return result.meta.changes ?? 0;
    },

    async removePainter(roomId: string, painterId: string): Promise<void> {
      await ready();
      const now = Date.now();
      // Keep the room even when it is empty: a live socket may still be using
      // it, and a just-created room must not vanish before its painter says hello.
      await db.batch([
        db.prepare('DELETE FROM painters WHERE room_id = ? AND id = ?').bind(roomId, painterId),
        db.prepare('UPDATE rooms SET last_active = ? WHERE id = ?').bind(now, roomId),
      ]);
    },

    async paint(roomId: string, changes: CellChange[]): Promise<void> {
      await ready();
      const row = await db
        .prepare('SELECT pixels FROM rooms WHERE id = ?')
        .bind(roomId)
        .first<{ pixels: string }>();
      if (row === null) {
        return;
      }

      const pixels = parsePixels(row.pixels);
      for (const change of changes) {
        if (change.index >= 0 && change.index < CELL_COUNT) {
          pixels[change.index] = change.color;
        }
      }

      await db
        .prepare('UPDATE rooms SET pixels = ?, last_active = ? WHERE id = ?')
        .bind(JSON.stringify(pixels), Date.now(), roomId)
        .run();
    },

    async clear(roomId: string): Promise<void> {
      await ready();
      await db
        .prepare('UPDATE rooms SET pixels = ?, last_active = ? WHERE id = ?')
        .bind(JSON.stringify(emptyPixels()), Date.now(), roomId)
        .run();
    },
  };
});
