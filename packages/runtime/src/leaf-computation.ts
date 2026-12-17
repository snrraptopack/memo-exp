/**
 * Zero-allocation read frames for compiled leaf `RenderProgram`s (`compiler/src/core/emit/row-list.ts`).
 * Kept outside `computation.ts` so apps without leaf programs never pull entity registration
 * or write-batch creation through `createComputation`.
 */
import { getExtensionStore, registerEntity, unregisterSubtree, type Entity } from './kernel';
import { createWriteBatch, type WriteBatch } from './write-batch';
import { beginSiteFrame, finishSiteFrame, recycleEmptyFrame, type Computation } from './computation';

interface LeafEntityRecord {
  readonly id: string;
  readonly batch: WriteBatch;
  refs: number;
}

const leafEntities = new WeakMap<() => void, LeafEntityRecord>();

function leafSequence(): { next: number } {
  return getExtensionStore('aw:leaf-seq', () => ({ next: 0 }));
}

/** Start a zero-allocation read frame for a compiled leaf RenderProgram. */
export function beginLeaf(frame: Computation | null): Computation {
  return beginSiteFrame(frame);
}

/**
 * Finish a leaf RenderProgram read frame, returning `null` with zero allocations when no
 * tracked reactive state was read, and lazily registering one child entity for `render`
 * only when a tracked read actually occurred.
 */
export function endLeaf(
  frame: Computation,
  owner: { readonly id: string; readonly batch: WriteBatch | null; readonly entity?: Entity },
  render: () => void,
): Computation | null {
  if (owner.batch === null) {
    recycleEmptyFrame(frame, true);
    return null;
  }
  if (recycleEmptyFrame(frame, false)) return null;
  return finishSiteFrame(frame, owner.batch, () => {
    let record = leafEntities.get(render);
    if (record === undefined) {
      const parent = owner.entity?.id ?? owner.id;
      const leafId = `${parent}/l${++leafSequence().next}`;
      const entity: Entity = { id: leafId, parent, render };
      registerEntity(entity);
      const leafBatch = createWriteBatch(entity);
      leafBatch.activate();
      record = { id: leafId, batch: leafBatch, refs: 0 };
      leafEntities.set(render, record);
    }
    const bound = record;
    bound.refs++;
    return {
      id: bound.id,
      notify: bound.batch.mark,
      dispose() {
        bound.refs--;
        if (bound.refs === 0) {
          leafEntities.delete(render);
          unregisterSubtree(bound.id);
        }
      },
    };
  });
}
