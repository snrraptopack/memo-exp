/**
 * What says where a box stands that is taken out of the line (`position: absolute`), and how large it is: by its rules
 * (`src/css/css-hints.ts`) or by its own `style` (`lynx/layout/apart.ts`).
 */
import { words } from './value-parts.ts';

export type Side = 'top' | 'right' | 'bottom' | 'left';
export type PlacedBy = Side | `${'' | 'min-' | 'max-'}${'width' | 'height'}`;

/** What one says for each of those. */
export type Places = Readonly<Partial<Record<PlacedBy, string>>>;

const BY_NAME = /^(?:top|right|bottom|left|(?:min-|max-)?(?:width|height))$/;

/** What `inset` and the like say, where words run from left to right. */
const SIDES: Readonly<Record<string, readonly Side[]>> = {
  '': ['top', 'right', 'bottom', 'left'],
  '-block': ['top', 'bottom'],
  '-inline': ['left', 'right'],
  '-block-start': ['top'],
  '-block-end': ['bottom'],
  '-inline-start': ['left'],
  '-inline-end': ['right'],
};

/** What a declaration says of it: `inset: 0 auto` says four things, `color` none. */
export function placesIn(property: string, value: string): readonly (readonly [PlacedBy, string])[] {
  if (BY_NAME.test(property)) {
    return [[property as PlacedBy, value]];
  }
  const sides = property.startsWith('inset') ? SIDES[property.slice('inset'.length)] : undefined;
  if (sides === undefined) {
    return [];
  }
  const said = words(value);
  // The second is the first where there is none, and what is across from a side where that has none.
  return sides.map((side, index) => [side, said[index] ?? said[index - 2] ?? said[0]!]);
}

/** A `style` with each side by its own name, as Lynx knows no `inset`. */
export function withSidesNamed(style: string): string {
  return !style.includes('inset') ? style : style.replace(/(^|;)\s*(inset[\w-]*)\s*:([^;]*)/g, (all, before: string, name: string, value: string) => {
    const sides = placesIn(name, value);
    return sides.length === 0 ? all : `${before} ${sides.map(([side, said]) => `${side}: ${said}`).join('; ')}`;
  });
}
