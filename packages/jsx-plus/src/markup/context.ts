import { JsxPlusError, type Explanation, type Repair } from '../diagnostics';
import type { EventScopeSite } from '../events/scope';
import type { ChildView, ElementView, FragmentView, IfView } from '../model';
import type { Piece, Replacement } from '../source';

/** A child expression that was read separately and masked before host parsing. */
export interface ChildReplacement extends Replacement {
  readonly view: ChildView;
}

/** One complete element or fragment: its authored extent, emitted pieces and syntax view. */
export interface Markup extends ChildReplacement {
  readonly view: ElementView | FragmentView;
}

/** The normalized children of one body or conditional block. */
export interface Children {
  readonly views: ChildView[];
  readonly pieces: Piece[];
  /**
   * Each `const` declared among a `for` or `if` block's children, in order, without its `;`. The
   * views keep them in place; the lowering runs them before the block's markup (`children.ts`).
   */
  readonly declarations: Piece[][];
}

/**
 * A child-level `<` that the host read as a comparison but that is also one whole element,
 * ending at a closing tag of the same name (`element.ts`, `noteSameNameSibling`).
 */
export interface JoinedSibling {
  /** Authored offset of its `<`, where the missing `;` goes. */
  readonly position: number;
  /** Authored offset just after its opening tag's `>`. */
  readonly openingEnd: number;
}

/** State shared by every reader while one source file is normalized. */
export class MarkupContext {
  /**
   * Conditional child blocks, keyed by the authored offset of their `{`.
   * The body scanner reads each block with the child grammar as soon as it
   * closes, then blanks it so the outer host `if` parses. The child reader
   * later finds the already-normalized children here.
   */
  readonly blocks = new Map<number, Children>();

  /** Only the enclosing block knows whether a conditional is the entire row. */
  readonly conditionalRows = new WeakMap<IfView, () => Piece[]>();

  /** Names of the elements being read, outermost first (`''` for a fragment). */
  readonly open: string[] = [];

  /** Candidates for a missing `;`, reported only if the file then fails (`normalize.ts`). */
  readonly joinedSiblings: JoinedSibling[] = [];

  /** Auto-imported `@auwla/events` helper names collected during lowering. */
  readonly eventImports = new Set<string>();

  /** Built-in `@auwla/events` modifier names referenced in this file (checked for scope shadowing). */
  readonly usedShadowableModifiers = new Set<string>();

  /** Authored `@event` sites carrying shadowable built-in modifiers. */
  readonly eventScopeSites: EventScopeSite[] = [];

  constructor(
    readonly source: string,
    readonly filename: string,
    readonly checking = false,
    /** Resolved in-scope modifier overrides per `@event` authored offset (second pass only). */
    readonly shadowedEventScopes?: ReadonlyMap<number, ReadonlySet<string>>,
  ) {}

  /**
   * Throw an authored diagnostic. `end` is clamped to the source length.
   * `repairs` are editor-recovery guesses, best first (`Repair`).
   */
  error(explanation: Explanation, start: number, end = start + 1, repairs: readonly Repair[] = []): never {
    throw new JsxPlusError(explanation, this.filename, [start, Math.min(end, this.source.length)], this.source, repairs);
  }
}
