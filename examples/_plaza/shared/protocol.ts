// Types and constants shared by the browser and the server.
export const GRID = 32;
export const CELL_PIXELS = 20;

export const PIXEL_COLORS = [
  '#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179',
  '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57',
  '#ef476f', '#f08a5d', '#ffd166', '#06d6a0', '#118ab2', '#7b2cbf', '#c77dff', '#ffffff',
];

export type Tool = 'brush' | 'eraser' | 'fill';

export type CellChange = {
  index: number;
  color: string | null;
};

export type Painter = {
  id: string;
  name: string;
  color: string;
};

export type CanvasSnapshot = {
  type: 'snapshot';
  width: number;
  height: number;
  pixels: (string | null)[];
  you: string;
};

export type PaintEvent = {
  type: 'paint';
  changes: CellChange[];
};

export type ClearEvent = {
  type: 'clear';
};

export type CanvasEvent = CanvasSnapshot | PaintEvent | ClearEvent;

export type ClientMessage =
  | { type: 'hello'; name: string }
  | { type: 'ping' }
  | { type: 'paint'; changes: CellChange[] }
  | { type: 'clear' };

export type RoomSummary = {
  id: string;
  pixelCount: number;
  painterCount: number;
  updatedAt: number;
  createdAt: number;
};

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Turn a URL or form value into a room id, or null when it is not a valid code. */
export function normalizeRoomId(value: string | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  if (trimmed.toLowerCase() === 'lobby') {
    return 'lobby';
  }

  const code = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 3 || code.length > 10) {
    return null;
  }

  return code;
}

/** Make a short, readable room code from random bytes. */
export function makeRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  let code = '';
  for (const byte of bytes) {
    code += ROOM_CODE_ALPHABET[byte % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

export function countPainted(pixels: readonly (string | null)[]): number {
  let count = 0;
  for (const pixel of pixels) {
    if (pixel !== null) {
      count++;
    }
  }
  return count;
}
