/**
 * What a declaration says of how an element is built, and not only of how it looks: whether what is in it stands in a line,
 * whether it scrolls, whether it is a box of its own among words. By a rule (`src/css/css-hints.ts`) or by the element's own
 * `style` (`lynx/styles/own-hints.ts`).
 */
import { movesInRule, UNMOVED, type Move } from './moves.ts';

/** What gives an element a size or an edge of its own. */
const BOX_PROPERTY = /^(?:padding|border|width|height|min-width|min-height|background-image|box-shadow|margin|transform|aspect-ratio)(?!-(?:color|collapse))/;

export interface ShownAs {
  /** `flex` is grid too: every child of either is a box of its own. */
  readonly display: 'flex' | 'inline-flex' | 'block' | 'inline' | 'none';
  readonly grid?: true;
  readonly boxed?: true;
  readonly marker?: true;
}

/** What a `display` says. */
export function shownAs(value: string): ShownAs {
  if (value === 'none') {
    return { display: 'none' };
  }
  const inline = value.startsWith('inline');
  return {
    display: /flex|grid/.test(value) ? (inline ? 'inline-flex' : 'flex') : inline ? 'inline' : 'block',
    ...(/grid$/.test(value) ? { grid: true } : {}),
    ...(value === 'inline-block' ? { boxed: true } : {}),
    ...(value === 'list-item' ? { marker: true } : {}),
  };
}

/** Which way an element scrolls, by one of its `overflow`s. Undefined where that says nothing of it. */
export function scrollsBy(property: string, value: string): 'x' | 'y' | undefined {
  if (!/^overflow(?:-[xy])?$/.test(property) || !/auto|scroll/.test(value)) {
    return undefined;
  }
  // `overflow: auto hidden` says both, and the first is across.
  return property === 'overflow-x' || /^(?:auto|scroll)\s+(?:hidden|clip)$/.test(value) ? 'x' : 'y';
}

/** Whether a declaration makes a box of an element that would be words in a line. */
export function isBoxBy(property: string, value: string): boolean {
  if (/^padding(?:-|$)/.test(property)) {
    return !/^(?:0(?:px)?\s*)+$/.test(value);
  }
  return BOX_PROPERTY.test(property)
    && !/^(?:0(?:px)?|none|static|relative|auto)$/.test(value)
    && !(property === 'transform' && restsHere(value));
}

/** Whether a `transform` only leaves room for what an element's own style says, and moves nothing itself (`css-moves.ts`). */
export function restsHere(transform: string): boolean {
  const moves = movesInRule(transform);
  return moves !== undefined && Object.entries(moves.said).every(([name, said]) => said.replace(/\s/g, '') === UNMOVED[name as Move].replace(/\s/g, ''));
}
