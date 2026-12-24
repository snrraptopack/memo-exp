/**
 * What each child takes of the height of a grid that is a column of flexbox here. The build notes the grid's rows
 * (`src/css/css-rows.ts`). Which child stands in which is known here, with those left out that stand in none.
 */
import type { RowShares } from '../../src/css/css-rows';

/** What a child's own rules say of its place in the grid. */
export interface RowChild {
  /** Whether it takes no row: hidden, or laid out by itself with `position: absolute`. */
  readonly isOut: boolean;
  /** The row its `grid-row` names. */
  readonly row: number | undefined;
  /** Its `align-self`. */
  readonly down: string | undefined;
  /** Whether its row may be lower than what is in it, as one that scrolls or has `min-height: 0`. */
  readonly givesWay: boolean;
  /** The height its rules give it: one of its own, or `100%`, which is its row's. */
  readonly height: 'own' | 'full' | undefined;
}

/** As many places as `html.css` has an `aw-order-…` for. */
const LAST_PLACE = 8;

/** The class for where a child stands down its row, when it is not as tall as that. */
const DOWN: Readonly<Record<string, string>> = {
  start: 'aw-row-top', 'flex-start': 'aw-row-top', 'self-start': 'aw-row-top', baseline: 'aw-row-top',
  end: 'aw-row-bottom', 'flex-end': 'aw-row-bottom', 'self-end': 'aw-row-bottom',
  center: 'aw-row-middle',
};

/** The classes for each of a grid's children, in their order. None for one that takes no row. */
export function rowClasses({ tracks, down }: RowShares, children: readonly RowChild[]): (string | undefined)[] {
  const rows = rowsOf(children);
  const inOrder = rows.filter((row) => row !== undefined).sort((one, other) => one - other);
  const isMoved = rows.filter((row) => row !== undefined).some((row, index) => row !== inOrder[index]);

  return children.map((child, index) => {
    const row = rows[index];
    if (row === undefined) {
      return undefined;
    }
    const share = tracks[Math.min(row, tracks.length) - 1]!;
    // One with a height of its own leaves the rest of its row empty.
    const stands = child.height === 'full' ? undefined : DOWN[child.down ?? down ?? ''] ?? (child.height === 'own' ? DOWN.start : undefined);
    const fills = stands === undefined && (share === 'fill' || (share === 'grow' && child.givesWay));
    const classes: string[] = [];
    if (share.startsWith('aw-tall-')) {
      classes.push(share);
    } else if (stands !== undefined || share === 'own') {
      // The space that is left goes to its margins.
      classes.push(child.givesWay ? 'aw-row-yields' : 'aw-row-own', ...(stands === undefined || share === 'own' ? [] : [stands]));
    } else {
      classes.push(fills ? 'aw-row-fill' : 'aw-row-grow');
    }
    if (child.height === 'full' && !fills && !share.startsWith('aw-tall-')) {
      // Of its row. Here that would be of the whole grid.
      classes.push('aw-row-free');
    }
    if (isMoved) {
      classes.push(`aw-order-${Math.min(inOrder.indexOf(row) + 1, LAST_PLACE)}`);
    }
    return classes.join(' ');
  });
}

/** The row of each child, from 1: the one it names, and for the others the next one that is free. */
function rowsOf(children: readonly RowChild[]): (number | undefined)[] {
  const taken = new Set(children.flatMap(({ row, isOut }) => (row === undefined || isOut ? [] : [row])));
  let next = 1;
  return children.map(({ row, isOut }) => {
    if (isOut) {
      return undefined;
    }
    if (row !== undefined) {
      return row;
    }
    while (taken.has(next)) {
      next += 1;
    }
    next += 1;
    return next - 1;
  });
}
