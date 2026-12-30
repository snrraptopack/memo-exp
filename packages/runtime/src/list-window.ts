/**
 * The place where a renderer may say which rows of a long list exist.
 *
 * In a browser nothing is installed here, and a list has a row for each of its items. A renderer for a phone, where a
 * row costs far more to make, can install windows instead (`packages/universal/lynx/layout/far-rows.ts`). A list then
 * makes the rows that its window has, and the others as the window grows. The app writes nothing for it.
 *
 * Both ways a list may take ask here: compiled rows (`row-list.ts`) and rows of stored JSX (`render-value.ts`).
 * A row of the second kind may have state of its own, so one that was made stays, wherever the window goes.
 */

/** Items that follow one another and have no row. */
export interface RowGap {
  readonly from: number;
  readonly count: number;
  /** The first node of the row after them, or null where the list ends with them. */
  readonly before: Node | null;
}

/** Which rows of one list are to exist: those of the items from `from` up to `to`. */
export interface ListWindow {
  readonly from: number;
  readonly to: number;
  /**
   * The list has `count` items in the pass that begins now. `at` is where the window begins among them, by where the
   * items of its rows are now, or -1 when they are others, and null for a list that has no rows yet.
   */
  fit(count: number, at: number | null): void;
  /**
   * `row` is the first node of a row that was just made, which may not be in the page yet. Whether the list, which had
   * none as the pass began, has enough of them for now: `to` is then the item after it. False for a list that had rows.
   */
  enough(row: Node): boolean;
  /** The pass is over. `first` is the first node of the window's first row, and `gaps` are the items that have no row. */
  shown(first: Node | null, gaps: readonly RowGap[]): void;
  /** The list goes. */
  end(): void;
}

/**
 * `place` is the text that ends the list. `more` makes the rows that the window has come to have since the last pass,
 * at once. Whoever calls it does so in the list's application, and commits what the rows' effects are to do.
 *
 * `keepsRows`: a row that was made stays when the window goes elsewhere. Without it, the rows outside the window go.
 */
export type OpenListWindow = (place: Text, more: () => void, keepsRows: boolean) => ListWindow;

/** What opens a list's window. Null in a browser, where each list pays this one check. */
export let openListWindow: OpenListWindow | null = null;

/** Install `open`, or null to have every list make all its rows again. */
export function installListWindows(open: OpenListWindow | null): void {
  openListWindow = open;
}
