/**
 * What a component holds: its state, its derived values and what its data sources gave (`wiki/devtools.md`). The compiler
 * notes each one, with the line it is written on and a way to look at the variable.
 */
import { markHandle } from '@auwla/runtime';
import type { StateNote } from '@auwla/runtime/hot';
import { settings } from './settings';
import { copyOf, HIDDEN, inFull, inShort, isSecret, type Budget, type Copy } from './values';

const word = (text: string): Copy => markHandle({ type: 'word' as const, text });

/** What a note's variable holds now. */
export function valueOf(note: StateNote, budget?: Budget): Copy {
  if (isSecret(note.name)) return word(HIDDEN);

  try {
    const value = note.read();
    return note.kind === 'source' ? sourceValue(value, budget) : copyOf(value, budget);
  } catch {
    // Declared further down than where the component stopped.
    return word('not set yet');
  }
}

/** What a request or a form holds. A form's getters are the framework's, so they may be read. */
function sourceValue(value: unknown, budget?: Budget): Copy {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return copyOf(value, budget);

  if ('submit' in value && 'pending' in value) {
    const form = value as Record<string, unknown>;
    const isEmpty = (part: unknown) => part === undefined || (typeof part === 'object' && part !== null && Object.keys(part).length === 0);
    const names = ['pending', 'errors', 'values', 'result'].filter((name) => !isEmpty(form[name]));
    return copyOf(Object.fromEntries(names.map((name) => [name, form[name]])), budget);
  }

  return 'sources' in value ? word('waiting for the server') : copyOf(value, budget);
}

/** One thing a component holds, for the panel and the report. */
export interface HeldRow {
  readonly name: string;
  readonly kind: string;
  readonly from: readonly string[];
  readonly line: number;
  readonly value: Copy;
  readonly short: string;
  readonly full: string;
}

export function heldBy(id: string): HeldRow[] {
  return settings.inspector.statesOf(id).map((note) => {
    const value = valueOf(note);
    return markHandle({ name: note.name, kind: note.kind, from: note.from, line: note.line, value, short: inShort(value), full: inFull(value) });
  });
}

/** The values of a whole page together: on a page of thousands of components, the last ones are not kept. */
const MOST_OF_A_PAGE = 20_000;

/** What every component holds, kept to say later what a change made of it. */
export class Kept {
  private readonly values = new Map<string, Map<string, Copy>>();

  /** Keeps what new components hold, and forgets those that left. */
  follow(): void {
    const { inspector } = settings;
    const mounted = inspector.mountedComponents();
    const budget: Budget = { left: MOST_OF_A_PAGE };

    for (const id of mounted) {
      if (this.values.has(id) || budget.left <= 0) continue;
      const notes = inspector.statesOf(id);
      if (notes.length > 0) this.values.set(id, new Map(notes.map((note) => [note.name, valueOf(note, budget)])));
    }

    if (this.values.size <= mounted.length) return;
    const stays = new Set(mounted);
    for (const id of this.values.keys()) {
      if (!stays.has(id)) this.values.delete(id);
    }
  }

  /** What it held before and holds now, which is kept from here on. `before` is undefined when it was not known. */
  take(id: string, note: StateNote): { readonly before: Copy | undefined; readonly after: Copy } {
    const held = this.values.get(id) ?? new Map<string, Copy>();
    const before = held.get(note.name);
    const after = valueOf(note);
    held.set(note.name, after);
    this.values.set(id, held);
    return { before, after };
  }
}
