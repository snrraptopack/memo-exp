/**
 * creation-numbers.ts — writing creation numbers (`runtime/src/adoption.ts`): `<!--[N-->` goes
 * before creation N, so a browser can take that node for it. A node HTML cannot hold, such as an
 * empty text, is written `<!--[N/-->`, and the browser makes it again.
 *
 * A view carries its own number and writes it while numbers are written (`writingCreations`); a
 * page's HTML (`ViewHtml`) is numbered by the slot that shows it, through the session's map.
 * Moved from the string document when it went (2026-12-12).
 */

/** The numbers of the nodes being written, while the session writes them. */
let creationIds: WeakMap<object, string> | null = null;

/** Serializes with each created node's number in front of it. */
export function writeCreations<T>(ids: WeakMap<object, string>, write: () => T): T {
  const previous = creationIds;
  creationIds = ids;
  try {
    return write();
  } finally {
    creationIds = previous;
  }
}

/** Whether creation numbers are being written now (`writeCreations`); a view writes its own then. */
export function writingCreations(): boolean {
  return creationIds !== null;
}

/** The number in front of a node, around what it serializes to. */
export function numbered(node: object, html: string): string {
  const id = creationIds?.get(node);
  if (id === undefined) return html;
  return html === '' ? `<!--[${id}/-->` : `<!--[${id}-->${html}`;
}
