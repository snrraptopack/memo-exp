/**
 * What the History API host stores in `history.state`: the application's own state, with the
 * entry's key and index beside it. The key names the entry's saved scroll position; the index
 * tells a traversal how far it went, so a blocked or failed one can go back.
 */

/** Where the runtime stands in the session history. */
export interface HistoryPosition {
  /** The current entry's key: its scroll position is saved under it. */
  key: string;
  /** The current entry's index, counted from where the runtime started. */
  index: number;
  /** The index of the entry the browser is on, as last reported; a push goes one past it. */
  browserIndex: number;
}

export function wrapHistoryState(userState: unknown, key: string, index: number): unknown {
  return { __aw_val: userState, __aw_key: key, __aw_index: index };
}

export function unwrapHistoryState(storedState: unknown): { userState: unknown; key: string | null; index: number | null } {
  if (storedState !== null && typeof storedState === 'object') {
    const obj = storedState as Record<string, unknown>;
    const key = typeof obj.__aw_key === 'string' ? obj.__aw_key : null;
    const index = key !== null && Number.isInteger(obj.__aw_index)
      ? obj.__aw_index as number : null;
    if (key !== null && '__aw_val' in obj) {
      return { userState: obj.__aw_val, key, index };
    }
    if (key !== null) {
      const { __aw_key, __aw_index, ...rest } = obj;
      return { userState: rest, key, index };
    }
  }
  return { userState: storedState, key: null, index: null };
}

export function generateHistoryKey(): string {
  return `k_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
