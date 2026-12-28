/**
 * Corners as round as their box can be, with an edge around it: `border-radius: 999px; border: 1px solid`. The desktop's
 * Lynx draws these with steps, and `lynx/layout/round-corners.ts` tells why, and what the page does about it.
 */
import { withSumsWorkedOut } from './sums.ts';

/** How much rounder than its box a corner has to be asked for at least, in pixels. A smaller one fits in most boxes there are. */
const ROUND = 8;

/** How far below half of the box the corners stay. Nobody sees that, and nothing has to be made to fit. */
const ROOM = 0.05;

/** The radius that a declaration gives all four corners. Undefined where it says nothing of them, and empty where they are not all alike. */
export function cornersIn(property: string, value: string): string | undefined {
  if (/^border-(?:top|bottom|start|end)-(?:left|right|start|end)-radius$/.test(property)) {
    return '';
  }
  return property !== 'border-radius' ? undefined : /^[^\s/]+$/.test(value.replace(/\([^]*\)/g, '()')) ? value : '';
}

/** Whether such a radius may be more than its box has room for. One in a variable may. */
export function mayBeFull(corners: string): boolean {
  const [, size, unit] = /^([\d.]+(?:e[+-]?\d+)?)(px|r?em|%)$/.exec(corners) ?? [];
  return size === undefined ? /\(/.test(corners) : unit === '%' ? Number(size) >= 50 : Number(size) * (unit === 'px' ? 1 : 16) >= ROUND;
}

/** Whether a declaration gives a box an edge. Undefined where it says nothing of that. */
export function edgeIn(property: string, value: string): boolean | undefined {
  if (!/^border(?:-width|-style)?$/.test(property)) {
    return undefined;
  }
  return !/^(?:0(?:px)?|none|hidden)$/.test(value.trim()) && !/^0(?:px)?\s/.test(value.trim());
}

/** The radius for a box of this size, in pixels, where the one it has does not fit. */
export function radiusFor(corners: string, width: number, height: number): number | undefined {
  const [, size, unit] = /^([\d.]+(?:e[+-]?\d+)?)(px|r?em|%)$/.exec(withSumsWorkedOut(corners).trim()) ?? [];
  const half = Math.min(width, height) / 2;
  if (size === undefined || half <= ROOM) {
    return undefined;
  }
  if (unit === '%') {
    // In a box that is longer one way it is an oval, which has no one radius.
    return Number(size) >= 50 && Math.abs(width - height) < 0.5 ? half - ROOM : undefined;
  }
  return Number(size) * (unit === 'px' ? 1 : 16) > half - ROOM ? half - ROOM : undefined;
}
