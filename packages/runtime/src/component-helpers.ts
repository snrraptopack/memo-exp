/** Compact runtime helpers for component setup shells and takeover storage. */
import { createBuildScope, type BuildFrame, type BuildScope } from './build-scope';
import { registerEntity, type Entity, type EntityId } from './kernel';
import { createWriteBatch, unchangedWrite } from './write-batch';

export interface TakeoverSlot<T = unknown> {
  value: T;
  taken: boolean;
}

/**
 * Shared storage adapter for a derived binding that can be taken over by a later
 * assignment (`features/derived/takeover.ts`). Preserves native assignment/update
 * evaluation order while collapsing the inline getter/setter boilerplate.
 */
export function createTakeover<T>(
  get: () => T,
  set: (value: T) => void,
  scope: BuildScope,
  bump: (building: boolean) => void,
  commit: () => void,
  onTakeover?: () => void,
  before?: (previous: T, next: T) => void,
): TakeoverSlot<T> {
  const slot: TakeoverSlot<T> = {
    taken: false,
    get value() {
      return get();
    },
    set value(next: T) {
      const building = scope.building();
      if (building && slot.taken) return;
      if (before !== undefined) before(get(), next);
      const same = !building && unchangedWrite(get(), next);
      set(next);
      if (!same) bump(building);
      if (!building) {
        slot.taken = true;
        if (onTakeover !== undefined) onTakeover();
        if (!same) commit();
      }
    },
  };
  return slot;
}

/**
 * Initialize a stateful component's entity, write batch, build scope, and setup
 * frame in one call (`core/emit/dom.ts`), keeping the entity registered before
 * setup executes so partial failures tear down cleanly.
 */
export function openComponent(
  id: EntityId,
  parent: EntityId | null,
  render: () => void,
): readonly [Entity, ReturnType<typeof createWriteBatch>, BuildScope, BuildFrame] {
  const entity: Entity = { id, parent, render };
  const writes = createWriteBatch(entity);
  registerEntity(entity);
  const scope = createBuildScope();
  return [entity, writes, scope, scope.enterSetup(entity)];
}
