/**
 * Names for generated bindings that cannot collide with the module's own:
 * `_update`, then `_update2` if the author already uses `_update`.
 */
import type { Node, Statement } from 'yuku';
import type { BindingNode } from '../graph';
import type { Module } from '../resolve';
import { numberLiteral, statement } from './quote';

/** One 30-bit word of a component's dirty/active bitmask pair. */
export interface BitmaskWord {
  readonly dirty: string;
  readonly mask: string;
}

/**
 * Component-level dirty bitmask shared across props, writes, mutations, memos,
 * and sites (`core/emit/dom.ts`). Uses one 30-bit word for up to 30 state
 * bindings and adds extra words automatically when a component has more, so
 * large components never fall back to per-binding version counters.
 */
export interface ComponentBitmask {
  /** 30-bit dirty/mask pairs (`words[0]` is `_dirty`/`_mask`, `words[1]` is `_dirty2`/`_mask2`, ...). */
  readonly words: readonly BitmaskWord[];
  /** Single-word shorthand (`words[0].dirty`). */
  readonly dirty: string;
  /** Single-word shorthand (`words[0].mask`). */
  readonly mask: string;
  /** Word index (`0`, `1`, ...) and bit (`1 << 0` .. `1 << 29`) per component binding. */
  readonly slots: ReadonlyMap<BindingNode, { readonly word: number; readonly bit: number }>;
  /**
   * Bindings that also keep a monotonic version counter because they are read by
   * `trackRead` (`trackedReads`), `rowList.route(...)`, or watched statements.
   */
  readonly versioned: ReadonlySet<BindingNode>;
  /** Target word updated by writes (`'dirty'` for normal writes, `'mask'` for synchronous replay writes). */
  readonly writeTarget?: 'dirty' | 'mask';
}

/** Group `bindings` into per-word bit masks (only words with a non-zero mask are returned). */
export function bitmaskWordMasks(
  bitmask: ComponentBitmask,
  bindings: Iterable<BindingNode>,
): { readonly word: number; readonly mask: number }[] {
  const perWord = new Map<number, number>();
  for (const binding of bindings) {
    const slot = bitmask.slots.get(binding);
    if (slot === undefined) continue;
    perWord.set(slot.word, (perWord.get(slot.word) ?? 0) | slot.bit);
  }
  return [...perWord.entries()]
    .sort(([left], [right]) => left - right)
    .map(([word, mask]) => ({ word, mask }));
}

/** Build a JS condition testing whether any bit in `bindings` is set in the active pass mask(s). */
export function bitmaskTest(bitmask: ComponentBitmask, bindings: Iterable<BindingNode>): string | null {
  const parts = bitmaskWordMasks(bitmask, bindings).map(({ word, mask }) => `(${bitmask.words[word]!.mask} & ${mask})`);
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0]! : `(${parts.join(' || ')})`;
}

/** Build statements setting the bit(s) for `bindings` (and bumping monotonic versions where needed). */
export function bitmaskBumpStatements(
  bitmask: ComponentBitmask,
  bindings: readonly BindingNode[],
  versions: ReadonlyMap<BindingNode, string>,
  target: 'dirty' | 'mask' = bitmask.writeTarget ?? 'dirty',
): Statement[] {
  const out: Statement[] = [];
  for (const { word, mask } of bitmaskWordMasks(bitmask, bindings)) {
    const varName = target === 'mask' ? bitmask.words[word]!.mask : bitmask.words[word]!.dirty;
    out.push(statement('$$target |= $$mask;', { target: varName, mask: numberLiteral(mask) }));
  }
  for (const binding of bindings) {
    if (bitmask.versioned.has(binding)) {
      out.push(statement('$$version++;', { version: versions.get(binding)! }));
    }
  }
  return out;
}

export class Names {
  readonly #taken = new Set<string>();
  /** Where the numbers of a base go on: those before are taken, and a name is never given back. */
  readonly #next = new Map<string, number>();
  readonly #owned = new Map<Node, Map<string, string>>();
  /**
   * Module-level declarations made while emitting nested code (a template's
   * cache and builder); `emitDom` places them with its other hoisted statements.
   */
  readonly hoisted: Statement[] = [];
  /** Additional module imports requested while emitting (placed at top of hoisted). */
  readonly importStatements: Statement[] = [];
  readonly #imports = new Map<string, string>();
  /** One hoisted template per distinct description: a row and its component share theirs. */
  readonly templates = new Map<string, string>();
  /** One constant for each distinct set of read fields (`read-fields.ts`). */
  readonly fieldSets = new Map<string, string>();

  /**
   * Whether this module is printed for the server's program (`routedEnvironment: 'server'`), whose
   * templates are views that write HTML instead of nodes (`template.ts`, `wiki/compiler/server-html.md`).
   */
  readonly server: boolean;

  constructor(module: Module, server = false) {
    this.server = server;
    for (const binding of module.bindings) this.#taken.add(binding.name);
    for (const reference of module.references) this.#taken.add(reference.name);
  }

  /** Imports `exported` from `specifier` once per module, returning its fresh local name. */
  importFrom(specifier: string, exported: string, base: string): string {
    const key = `${specifier}\0${exported}`;
    let local = this.#imports.get(key);
    if (local === undefined) {
      local = this.fresh(base);
      this.#imports.set(key, local);
      this.importStatements.push(statement(`import { ${exported} as $$local } from ${JSON.stringify(specifier)};`, { local }));
    }
    return local;
  }

  /** A fresh name based on `base`. */
  fresh(base: string): string {
    let counter = this.#next.get(base) ?? 1;
    let name = counter === 1 ? base : `${base}${counter}`;
    while (this.#taken.has(name)) name = `${base}${++counter}`;
    this.#taken.add(name);
    this.#next.set(base, counter + 1);
    return name;
  }

  /**
   * One fresh name per authored node and base, the same for every emitter that
   * asks: a row list is declared by its site and passed to `map` by the
   * mutation lowering; a shared binding's peek, version and key are declared
   * by `shared-dom.ts` and passed to the row lists that route on it.
   */
  of(node: Node, base: string): string {
    let names = this.#owned.get(node);
    if (names === undefined) this.#owned.set(node, names = new Map());
    let name = names.get(base);
    if (name === undefined) names.set(base, name = this.fresh(base));
    return name;
  }

  reserve(name: string): void { this.#taken.add(name); }

  readonly #keys = new Map<string, number>();

  /**
   * A short number for `text`, the same each time it is asked and different for every other text
   * of the module: `0`, `1`, … in the order first asked. A site's preparation read
   * (`core/emit/sites.ts`) is named by it instead of its place in the source (`"3702:3718:text"`).
   */
  key(text: string): number {
    let key = this.#keys.get(text);
    if (key === undefined) this.#keys.set(text, key = this.#keys.size);
    return key;
  }
}
