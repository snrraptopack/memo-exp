/** What a long list tells Lynx when its rows change (`lynx/layout/list.ts`). */
import { expect, it } from 'bun:test';
import { difference } from '../../lynx/layout/list';

/** Do to `before` what Lynx's list does with the answer: take out, then put in from the top. */
function applied(before: string, now: string): string {
  const { removed, inserted } = difference([...before], [...now]);
  const rows = [...before].filter((_row, place) => !removed.includes(place));
  for (const place of inserted) {
    rows.splice(place, 0, [...now][place]!);
  }
  return rows.join('');
}

it('says which rows go and which come', () => {
  expect(difference(['a', 'b', 'c'], ['a', 'c', 'd'])).toEqual({ removed: [1], inserted: [2] });
  expect(difference([], ['a', 'b'])).toEqual({ removed: [], inserted: [0, 1] });
  expect(difference(['a', 'b'], [])).toEqual({ removed: [0, 1], inserted: [] });
  expect(difference(['a', 'b'], ['a', 'b'])).toEqual({ removed: [], inserted: [] });
});

it('moves only the rows that must move', () => {
  // The last goes first, and the first goes last: one row each, however long the list.
  expect(difference([...'abcdef'], [...'fabcde'])).toEqual({ removed: [5], inserted: [0] });
  expect(difference([...'abcdef'], [...'bcdefa'])).toEqual({ removed: [0], inserted: [5] });
});

it('leads to the new rows, whatever changed', () => {
  for (const [before, now] of [['abcdef', 'fedcba'], ['abc', 'xaybzc'], ['abcdef', 'bdxfa'], ['', 'abc'], ['hello', '']] as const) {
    expect(applied(before, now)).toBe(now);
  }
});
