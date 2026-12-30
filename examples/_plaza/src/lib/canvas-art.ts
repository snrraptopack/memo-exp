import { GRID } from '../../shared/protocol';

const ALIAS_ADJECTIVES = [
  'Cobalt',
  'Coral',
  'Mint',
  'Amber',
  'Violet',
  'Teal',
  'Scarlet',
  'Olive',
  'Indigo',
  'Sunny',
  'Lucky',
  'Brave',
  'Quiet',
  'Swift',
  'Neon',
  'Golden',
];

const ALIAS_NOUNS = [
  'Fox',
  'Otter',
  'Heron',
  'Panda',
  'Koala',
  'Finch',
  'Tiger',
  'Gecko',
  'Moth',
  'Owl',
  'Whale',
  'Lynx',
  'Robin',
  'Seal',
  'Wren',
  'Yak',
];

export function randomAlias(): string {
  const adjective = ALIAS_ADJECTIVES[Math.floor(Math.random() * ALIAS_ADJECTIVES.length)];
  const noun = ALIAS_NOUNS[Math.floor(Math.random() * ALIAS_NOUNS.length)];
  return `${adjective} ${noun}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter((part) => part.length > 0);
  if (parts.length === 0) {
    return '?';
  }

  const first = parts[0][0] ?? '?';
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '';
  return (first + last).toUpperCase().slice(0, 2);
}

export function drawCell(canvas: HTMLCanvasElement, index: number, color: string | null): void {
  const context = canvas.getContext('2d');
  if (context === null) {
    return;
  }

  const size = canvas.width / GRID;
  const x = (index % GRID) * size;
  const y = Math.floor(index / GRID) * size;
  context.fillStyle = color ?? '#ffffff';
  context.fillRect(x, y, size, size);
}

export function drawAll(canvas: HTMLCanvasElement, pixels: readonly (string | null)[]): void {
  const context = canvas.getContext('2d');
  if (context === null) {
    return;
  }

  const size = canvas.width / GRID;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);

  for (let index = 0; index < pixels.length; index++) {
    const color = pixels[index];
    if (color === null) {
      continue;
    }

    context.fillStyle = color;
    context.fillRect((index % GRID) * size, Math.floor(index / GRID) * size, size, size);
  }
}

/** Find the grid cell under a pointer, or -1 when the pointer is outside the canvas. */
export function cellAtPoint(canvas: HTMLCanvasElement, clientX: number, clientY: number): number {
  const bounds = canvas.getBoundingClientRect();
  if (bounds.width === 0 || bounds.height === 0) {
    return -1;
  }

  const x = Math.floor(((clientX - bounds.left) / bounds.width) * GRID);
  const y = Math.floor(((clientY - bounds.top) / bounds.height) * GRID);
  if (x < 0 || x >= GRID || y < 0 || y >= GRID) {
    return -1;
  }

  return y * GRID + x;
}

/** Every cell on the line between two cells, so fast drags do not leave gaps. */
export function lineIndices(from: number, to: number): number[] {
  let x0 = from % GRID;
  let y0 = Math.floor(from / GRID);
  const x1 = to % GRID;
  const y1 = Math.floor(to / GRID);

  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const stepX = x0 < x1 ? 1 : -1;
  const stepY = y0 < y1 ? 1 : -1;
  let error = dx + dy;

  const cells: number[] = [];
  while (true) {
    cells.push(y0 * GRID + x0);
    if (x0 === x1 && y0 === y1) {
      break;
    }

    const doubled = 2 * error;
    if (doubled >= dy) {
      error += dy;
      x0 += stepX;
    }
    if (doubled <= dx) {
      error += dx;
      y0 += stepY;
    }
  }

  return cells;
}

/** All connected cells with the same color as the start cell. */
export function floodFill(
  pixels: readonly (string | null)[],
  start: number,
  replacement: string | null,
): number[] {
  if (start < 0 || start >= pixels.length) {
    return [];
  }

  const target = pixels[start];
  if (target === replacement) {
    return [];
  }

  const visited = new Uint8Array(pixels.length);
  const queue: number[] = [start];
  visited[start] = 1;
  const filled: number[] = [];

  while (queue.length > 0) {
    const index = queue.pop()!;
    filled.push(index);

    const x = index % GRID;
    const y = Math.floor(index / GRID);

    if (x > 0) {
      addNeighbor(index - 1);
    }
    if (x < GRID - 1) {
      addNeighbor(index + 1);
    }
    if (y > 0) {
      addNeighbor(index - GRID);
    }
    if (y < GRID - 1) {
      addNeighbor(index + GRID);
    }

    function addNeighbor(next: number) {
      if (visited[next] === 0 && pixels[next] === target) {
        visited[next] = 1;
        queue.push(next);
      }
    }
  }

  return filled;
}
