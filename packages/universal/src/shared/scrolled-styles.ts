/**
 * The styles that say something else in a box that scrolls: a size of so many percent, which is a part of what is seen of the
 * box (`lynx/layout/rooms.ts`), and where the box comes to rest (`lynx/layout/snapping.ts`). By the app's rules
 * (`src/css/css-hints.ts`) or by an element's own `style`.
 */
import { words } from './value-parts.ts';

/** Across or down. */
export type Axis = 'x' | 'y';

/** The sizes that may be so many percent, with the way each goes. `flex-basis` goes the way its flexbox does. */
const SIZES: Readonly<Record<string, Axis | undefined>> = {
  width: 'x', 'min-width': 'x', 'max-width': 'x',
  height: 'y', 'min-height': 'y', 'max-height': 'y',
  'flex-basis': undefined,
  'grid-auto-columns': 'x', 'grid-template-columns': 'x',
  'grid-auto-rows': 'y', 'grid-template-rows': 'y',
};

/** The names of the same where words run from left to right. */
const BY_LINES: Readonly<Record<string, string>> = {
  'inline-size': 'width', 'min-inline-size': 'min-width', 'max-inline-size': 'max-width',
  'block-size': 'height', 'min-block-size': 'min-height', 'max-block-size': 'max-height',
};

/** The size a declaration sets, by the name of it: `flex: 0 0 80%` sets a `flex-basis`. */
export function sizeIn(property: string, value: string): readonly [name: string, value: string] | undefined {
  if (property === 'flex') {
    const basis = /^(?:none|auto|initial)$/.test(value) ? 'auto' : words(value).find((part, index) => index === 2 || !/^[\d.]+$/.test(part)) ?? '0px';
    return ['flex-basis', basis];
  }
  const name = BY_LINES[property] ?? property;
  return name in SIZES ? [name, value] : undefined;
}

/** Whether a size is one of the columns or the rows of a grid, and not of the element itself. */
export function isOfTracks(name: string): boolean {
  return name.startsWith('grid-');
}

/** Whether a size goes `axis`. */
export function goesAlong(name: string, axis: Axis): boolean {
  return (SIZES[name] ?? axis) === axis;
}

/** `value` with each part of `room`, so many pixels, as pixels. */
export function partsAsPixels(value: string, room: number): string {
  return value.replace(/(-?(?:\d+\.?\d*|\.\d+))%/g, (_, percent: string) => `${Math.round(room * Number(percent) * 100) / 10000}px`);
}

/** A `style` with the element's own sizes that go `axis` as pixels, where they are parts of `room`. */
export function withPartsAsPixels(style: string, room: number, axis: Axis): string {
  return !style.includes('%') ? style : style.replace(/(^|;)(\s*)([\w-]+)(\s*:)([^;]*)/g, (all, before: string, space: string, name: string, colon: string, value: string) => {
    const size = value.includes('%') ? sizeIn(name.toLowerCase(), value.trim()) : undefined;
    return size === undefined || isOfTracks(size[0]) || !goesAlong(size[0], axis) ? all : `${before}${space}${name}${colon}${partsAsPixels(value, room)}`;
  });
}

// ---- Where a box comes to rest -------------------------------------------------------------------

type Side = 'top' | 'right' | 'bottom' | 'left';

/** The room that is left beside what it rests at, by the box's `scroll-padding` and the element's own `scroll-margin`. */
export type RestRoom = Readonly<Partial<Record<`${'padding' | 'margin'}-${Side}`, string>>>;

const SIDES: Readonly<Record<string, readonly Side[]>> = {
  '': ['top', 'right', 'bottom', 'left'],
  '-top': ['top'], '-right': ['right'], '-bottom': ['bottom'], '-left': ['left'],
  '-block': ['top', 'bottom'], '-block-start': ['top'], '-block-end': ['bottom'],
  '-inline': ['left', 'right'], '-inline-start': ['left'], '-inline-end': ['right'],
};

/** What a declaration says of that room, for each side. */
export function restRoomIn(property: string, value: string): RestRoom | undefined {
  const [, sort, which] = /^scroll-(padding|margin)(-[\w-]+)?$/.exec(property) ?? [];
  const sides = sort === undefined ? undefined : SIDES[which ?? ''];
  if (sides === undefined) {
    return undefined;
  }
  const said = words(value);
  return Object.fromEntries(sides.map((side, index) => [`${sort}-${side}`, said[index] ?? said[index - 2] ?? said[0]!]));
}

/** What a `scroll-snap-type` asks for, for a box that scrolls `axis`: to rest only where something in it says, or where one is near. */
export function snapsAs(type: string, axis: Axis): 'mandatory' | 'proximity' | undefined {
  const [along, strictness] = type.trim().split(/\s+/);
  const isAlong = along === 'both' || along === axis || along === (axis === 'x' ? 'inline' : 'block');
  return !isAlong ? undefined : strictness === 'mandatory' ? 'mandatory' : 'proximity';
}

/** Which part of an element its box rests at, for a `scroll-snap-align`: the second word is the one across. */
export function alignedAs(align: string, axis: Axis): 'start' | 'center' | 'end' | undefined {
  const [down, across = down] = align.trim().split(/\s+/);
  const said = axis === 'x' ? across : down;
  return said === 'start' || said === 'center' || said === 'end' ? said : undefined;
}
