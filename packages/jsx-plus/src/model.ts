import type { SourceStylesheetRecipe } from '@auwla/compiler';

/** Syntax-only views. Ref and semantic binding nodes stay in compiler. */
export type Range = readonly [number, number];

export interface ExpressionView {
  readonly kind: 'expression';
  readonly range: Range;
  readonly source: string;
}

export interface ElementView {
  readonly kind: 'element';
  readonly range: Range;
  readonly name: string;
  readonly children: readonly ChildView[];
}

export interface FragmentView {
  readonly kind: 'fragment';
  readonly range: Range;
  readonly children: readonly ChildView[];
}

export interface BlockView {
  readonly kind: 'block';
  readonly range: Range;
  readonly children: readonly ChildView[];
}

export interface IfView {
  readonly kind: 'if';
  readonly range: Range;
  readonly test: ExpressionView;
  readonly consequent: BlockView;
  readonly alternate: BlockView | IfView | null;
}

/** `for (const binding of iterable) { body }`; `binding` is the pattern's source. */
export interface ForView {
  readonly kind: 'for';
  readonly range: Range;
  readonly binding: ExpressionView;
  readonly iterable: ExpressionView;
  readonly body: BlockView;
}

/**
 * `const label = item.title.trim()` written among a `for` or `if` block's children (FINALIZE D22,
 * spec revision 11). It is only in a block's children, never an element's.
 */
export interface DeclarationView {
  readonly kind: 'declaration';
  readonly range: Range;
  readonly source: string;
}

export type ChildView = ExpressionView | ElementView | FragmentView | IfView | ForView | DeclarationView;

export interface VerbatimMapping {
  readonly kind: 'verbatim';
  readonly generated: Range;
  readonly authored: Range;
  /** Recovery can place a diagnostic at EOF without offering edits there. */
  readonly diagnosticOnly?: true;
}

export interface NormalizedSource {
  readonly code: string;
  readonly roots: readonly (ElementView | FragmentView)[];
  readonly mappings: readonly VerbatimMapping[];
  /** Static CSS, with local selectors scoped when static styles were authored. */
  readonly stylesheet?: string;
  /** Deferred source linking, consumed only by the compiler's source-language hook. */
  readonly styleRecipe?: SourceStylesheetRecipe;
}
