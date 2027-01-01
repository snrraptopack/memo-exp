/**
 * A server's conditional region (`wiki/compiler/server-html.md`): the branch a conditional shows, held
 * as a record in its view's hole instead of as nodes between two comments.
 *
 * A browser's conditional (`cond.ts`, `createCondRegion`) puts its branch between an opening
 * `aw:g:<id>` comment and a closing `/aw`, and swaps the nodes there. On a server nothing reads
 * those nodes, so the record keeps the branch's nodes and the server's view prints them between the
 * two comments (`packages/server/src/view.ts`). It decides as the browser's region does, in the same
 * order: pick a branch, update the same one in place, or dispose the old one and build the new one
 * numbered under the region (`buildInScope`, `b<index>`).
 */
import type { CondBranchFactory, CondEntry, CondRegion } from './cond';
import { buildInScope, type CreationScope } from './creation-scope';

export class ViewCond implements CondRegion {
  /** The opening comment's data. */
  readonly label: string;
  /** What the branch shown holds; null while none is. */
  nodes: readonly Node[] | null = null;
  /** Disposed: a browser's region removed its comments too, so the record prints nothing. */
  removed = false;

  private current = -1;
  private entry: CondEntry | null = null;

  constructor(
    id: string,
    private readonly pick: () => number,
    private readonly branches: readonly (CondBranchFactory | null)[],
    private readonly scope: CreationScope | undefined,
    /** The numbers the browser's two comments take as creations, when the render numbers them. */
    readonly openId: string | undefined,
    readonly closeId: string | undefined,
  ) {
    this.label = `aw:g:${id}`;
  }

  update(): void {
    if (this.removed) return;
    const index = this.pick();
    if (this.removed) return;
    if (index === this.current) {
      this.entry?.update();
      return;
    }
    if (this.entry !== null) {
      // Dispose, then take the branch out, as the browser's region retires one.
      const retired = this.entry;
      this.entry = null;
      this.nodes = null;
      this.current = -1;
      retired.dispose?.();
      if (this.removed) return;
    }
    const factory = this.branches[index] ?? null;
    const entry = factory === null ? null : buildInScope(this.scope, `b${index}`, () => factory());
    if (this.removed) {
      // The branch disposed this region while it was built.
      entry?.dispose?.();
      return;
    }
    this.entry = entry;
    this.nodes = entry?.nodes ?? null;
    this.current = index;
  }

  index(): number {
    return this.current;
  }

  dispose(): void {
    if (this.removed) return;
    this.removed = true;
    const retired = this.entry;
    this.entry = null;
    this.nodes = null;
    this.current = -1;
    retired?.dispose?.();
  }
}
