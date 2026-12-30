/**
 * The classes that the two pages have while one gives way to the other, in place of a browser's `::view-transition-old(page)`
 * and `::view-transition-new(page)`. The build says the app's rules with them (`src/css/css-transitions.ts`), and the page puts
 * them on (`lynx/pages/view-transition.ts`).
 */

/** What a class starts with, by what it says. */
const STARTS = { name: 'aw-vt-n-', look: 'aw-vt-c-', type: 'aw-vt-t-', group: 'aw-vt-g-' } as const;

/** Which of the two pages it is. */
export const SIDES = { old: 'aw-vt-old', new: 'aw-vt-new' } as const;

/** The class that every pair has: `::view-transition-group(*)`. */
export const ANY_GROUP = 'aw-vt-group';

/** The looks in which one page lies over the other and must hide it. A page seldom has a background of its own. */
export const COVERS: ReadonlySet<string> = new Set(['push']);

/** For a box that has the background of the page itself, which no other class gives. */
export const PAGE_BACK = 'aw-vt-page-back';

export function transitionClass(says: keyof typeof STARTS, word: string): string {
  return `${STARTS[says]}${word.replace(/[^\w-]/g, '_')}`;
}

/** All the classes of one of the two pages. */
export function transitionClasses(side: keyof typeof SIDES, { name, looks, types }: { readonly name: string; readonly looks: readonly string[]; readonly types: readonly string[] }): string {
  return [
    SIDES[side],
    ANY_GROUP,
    transitionClass('group', name),
    transitionClass('name', name),
    ...looks.map((look) => transitionClass('look', look)),
    ...types.map((type) => transitionClass('type', type)),
  ].join(' ');
}
