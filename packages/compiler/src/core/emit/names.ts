/**
 * Names for generated bindings that cannot collide with the module's own:
 * `_update`, then `_update2` if the author already uses `_update`.
 */
import type { Node, Statement } from 'yuku';
import type { BindingNode } from '../graph';
import type { Module } from '../resolve';

/**
 * Component-level dirty bitmask shared across props, writes, mutations, memos,
 * and sites (`core/emit/dom.ts`). Replaces per-binding version counters and
 * per-site `_seen`/`_from` snapshots for components with up to 30 state bindings.
 */
export interface ComponentBitmask {
  /** Accumulator updated by writes, props, mutation roots, and takeovers (`let _dirty = 0`). */
  readonly dirty: string;
  /** Active pass bitmask read by memos, sites, and conditional branches (`let _mask = 0`). */
  readonly mask: string;
  /** Bit (`1 << 0` .. `1 << 29`) assigned to each component binding. */
  readonly bits: ReadonlyMap<BindingNode, number>;
  /**
   * Bindings that also keep a monotonic version counter because they are read by
   * `trackRead` (`trackedReads`) or `rowList.route(...)`.
   */
  readonly versioned: ReadonlySet<BindingNode>;
}

export class Names {
  readonly #taken = new Set<string>();
  readonly #owned = new Map<Node, Map<string, string>>();
  /**
   * Module-level declarations made while emitting nested code (a template's
   * cache and builder); `emitDom` places them with its other hoisted statements.
   */
  readonly hoisted: Statement[] = [];
  /** One hoisted template per distinct description: a row and its component share theirs. */
  readonly templates = new Map<string, string>();

  /**
   * Whether this module is printed for the server's program (`routedEnvironment: 'server'`), whose
   * templates are views that write HTML instead of nodes (`template.ts`, `wiki5/design.md`).
   */
  readonly server: boolean;

  constructor(module: Module, server = false) {
    this.server = server;
    for (const binding of module.bindings) this.#taken.add(binding.name);
    for (const reference of module.references) this.#taken.add(reference.name);
  }

  /** A fresh name based on `base`. */
  fresh(base: string): string {
    let name = base;
    for (let counter = 2; this.#taken.has(name); counter++) name = `${base}${counter}`;
    this.#taken.add(name);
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
