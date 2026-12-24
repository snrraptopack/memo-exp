/**
 * The place where a renderer may keep a page that is left, in place of ending it.
 *
 * In a browser nothing is installed here. A page that is left ends: its effects stop, its state goes
 * and its nodes are removed. A renderer for a phone's app can install a keeper instead
 * (`packages/universal/lynx/pages/kept-pages.ts`). The keeper then holds the page while another is shown,
 * and gives it back when the person returns.
 *
 * The router is not part of this. It says which page to show, and the value slot or list that shows
 * the page (`render-value.ts`) asks the keeper as it changes from one page to the next.
 */
import type { CapturedRender } from './render-capture';
import type { RenderEntry, RenderOwner } from './render-value';

export interface PageKeeper {
  /** Whether one page is giving way to another now. A list then removes its rows one by one, to offer each. */
  readonly swapping: boolean;
  /**
   * Mount `shown`, or give back what was kept of it, updated to its new values. The caller puts the
   * entry's nodes where they belong. `place` is the text that ends the slot or the list, and tells
   * one from another.
   */
  mount(shown: CapturedRender, owner: RenderOwner, place: Text): RenderEntry;
  /**
   * `entry` gives way to something else. `nodes` are the ones it has now. True when the keeper took
   * it: it has taken the nodes out, and disposes the entry when it is done with it.
   */
  keep(entry: RenderEntry, nodes: readonly Node[]): boolean;
  /** The slot or list that `place` ends goes, and what was kept from there with it. */
  end(place: Text): void;
}

/** The installed keeper. Null in a browser, where each use costs this one check. */
export let pageKeeper: PageKeeper | null = null;

/** Install `keeper`, or null to have every page end again as it is left. */
export function installPageKeeper(keeper: PageKeeper | null): void {
  pageKeeper = keeper;
}
