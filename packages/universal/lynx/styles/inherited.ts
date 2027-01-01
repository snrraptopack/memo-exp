/**
 * Letters that keep the color and the font which their element's own class gives them.
 *
 * Lynx keeps with each element a copy of what the element takes from around it: the color, the font and the other
 * properties of `INHERITED`. It leaves out what the element has of its own. But it does not go over the copy when a class
 * gives the element such a property of its own later on:
 *
 *     <button class="tool">           the page has dark letters     the copy: `color: dark`
 *     <button class="tool active">    `.active { color: white }`    white now, but the copy still says `dark`
 *     … anything at all changes       Lynx applies the copy         dark on dark
 *
 * Lynx does make the copy anew when a property that the element's parent passes on is taken off the element. So where an
 * element may have come by such a property, the flush that shows it also gives the element one that means nothing
 * (`RENEWAL_PROPERTY`), and takes it off again right after (`flushPage`):
 *
 * - With the value that the page has, those in the element hear nothing of it.
 * - With another value they do, as it is passed on. So the copies in all of them are made anew too. That is for a class
 *   that colors what is in its element: `.tool.active .label { color: white }`.
 *
 * Lynx's newer way of working styles out has no such copy, but breaks animations on a phone. What is known of it, and
 * what to check before it is used: `wiki/native/style-engines.md`.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { INHERITED, RENEWAL_PROPERTY } from '../../src/shared/lynx-names';

/** What the page passes on, so that taking the property off an element leaves this. */
const OF_THE_PAGE = 'false';
const ANOTHER = 'true';

/** What the page's own style says for the above (`layout/safe-area.ts`). */
export const PAGE_RENEWAL_STYLE = `${RENEWAL_PROPERTY}: ${OF_THE_PAGE};`;

/** How far a change reaches: the element's own copy, or those of all that is in it too. */
export type Reach = 'itself' | 'all in it';

interface Renewal {
  readonly reach: Reach;
  /** What the element has of the property afterwards: nothing, but for the page. */
  readonly after: string | null;
}

/** The elements whose copies are to be made anew with the next flush. */
let waiting = new Map<ElementRef, Renewal>();
/** Those that have the property now, until the flush is over. */
let marked: ReadonlyMap<ElementRef, Renewal> = new Map();

/** Have Lynx make its copies anew with the next flush. */
export function renewInherited(element: ElementRef, reach: Reach): void {
  if (waiting.get(element)?.reach !== 'all in it') {
    waiting.set(element, { reach, after: null });
  }
}

/** The same for all on the page. */
export function renewInheritedOnPage(page: ElementRef): void {
  waiting.set(page, { reach: 'all in it', after: OF_THE_PAGE });
}

export function forgetRenewals(): void {
  waiting.clear();
}

/** A flush begins. */
export function markForRenewal(): void {
  if (waiting.size === 0) {
    return;
  }
  marked = waiting;
  waiting = new Map();
  for (const [element, { reach }] of marked) {
    __AddInlineStyle(element, RENEWAL_PROPERTY, reach === 'itself' ? OF_THE_PAGE : ANOTHER);
  }
}

/** It is over. Whether there was something to take off, which takes another flush. */
export function endRenewal(): boolean {
  if (marked.size === 0) {
    return false;
  }
  const elements = marked;
  marked = new Map();
  for (const [element, { after }] of elements) {
    __AddInlineStyle(element, RENEWAL_PROPERTY, after);
  }
  return true;
}

const IN_STYLE = new RegExp(`(?:^|[;\\s])(?:${INHERITED.join('|')})\\s*:`, 'gi');

/** Whether an element's own `style` says one of these properties now that it did not say before. */
export function stylesOwnMore(before: string, now: string): boolean {
  // Most styles say none, and this runs each time one changes.
  const said = now.match(IN_STYLE);
  if (said === null) {
    return false;
  }
  const saidBefore = namesIn(before.match(IN_STYLE));
  return namesIn(said).some((name) => !saidBefore.includes(name));
}

function namesIn(said: readonly string[] | null): string[] {
  return (said ?? []).map((part) => part.replace(/[;:\s]/g, '').toLowerCase());
}
