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
  return { __mmd_val: userState, __mmd_key: key, __mmd_index: index };
}

export function unwrapHistoryState(storedState: unknown): { userState: unknown; key: string | null; index: number | null } {
  if (storedState !== null && typeof storedState === 'object') {
    const obj = storedState as Record<string, unknown>;
    const key = typeof obj.__mmd_key === 'string' ? obj.__mmd_key : null;
    const index = key !== null && Number.isInteger(obj.__mmd_index)
      ? obj.__mmd_index as number : null;
    if (key !== null && '__mmd_val' in obj) {
      return { userState: obj.__mmd_val, key, index };
    }
    if (key !== null) {
      const { __mmd_key, __mmd_index, ...rest } = obj;
      return { userState: rest, key, index };
    }
  }
  return { userState: storedState, key: null, index: null };
}

export function generateHistoryKey(): string {
  return `k_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
