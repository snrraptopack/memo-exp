/** Compiled suspend values adapt the existing detached-region coordinator. */
import {
  createBuildScope,
  createComputation,
  createComponentValue,
  createContentHolder,
  createPreparedRegion,
  createRenderValue,
  createWriteBatch,
  getEntity,
  mutatedSince,
  mutationTime,
  noteReader,
  ownCleanup,
  readPreparationScope,
  registerEntity,
  unregisterSubtree,
} from '@auwla/runtime';
import {
  consumeSourceWaiting,
  presentSourceValue,
  readSourceValue,
  resolvePendingPresentation,
  WaitingSourceInputs,
  waitingSourceInputs,
  type SourcePresentation,
} from './source-readiness';
import { ownSourceFrame } from './source-scope';
import { askRegionAgain, showsPage } from './unshown-failure';

type RenderProgram = Parameters<typeof createRenderValue>[0];
type RenderOwner = Parameters<RenderProgram['mount']>[1];
type RenderEntry = ReturnType<RenderProgram['mount']>;
type PresentationEntity = Parameters<typeof registerEntity>[0];
type PresentationEntry = Omit<RenderEntry, 'nodes' | 'update'> & { nodes: Node[]; update(): void };

const programs = new Map<string, RenderProgram>();
let nextRegion = 0;

/** Props may forward handles; a host consumes its actual attribute values. */
export function createSourceComponentValue(
  callee: unknown,
  props: Record<PropertyKey, unknown>,
  key: unknown,
  policy?: SourcePresentation,
): unknown {
  if (typeof callee === 'object' && callee !== null && callee instanceof WaitingSourceInputs) {
    consumeSourceWaiting(callee);
  }

  for (const name in props) {
    const value = props[name];
    if (typeof value === 'object' && value !== null && value instanceof WaitingSourceInputs) {
      consumeSourceWaiting(value);
    }
  }

  const rawKey = key === undefined ? props.key : key;
  if (typeof callee === 'function' && (rawKey === undefined || (typeof rawKey !== 'object' && typeof rawKey !== 'function'))) {
    return createComponentValue(callee, props, rawKey, policy);
  }

  const tagWaiting = waitingSourceInputs([callee, rawKey]);

  if (tagWaiting !== undefined) {
    return presentSourceValue(tagWaiting, policy);
  }

  const tag = readSourceValue(callee);
  const identity = readSourceValue(rawKey);

  if (typeof tag !== 'string') {
    return createComponentValue(tag, props, identity, policy);
  }

  const required = Object.entries(props).flatMap(([name, value]) => {
    return name === 'children' || name === 'suspend' || name.startsWith('on') ? [] : [value];
  });
  const waiting = waitingSourceInputs(required);

  if (waiting !== undefined) {
    return presentSourceValue(waiting, policy);
  }

  const attributes: Record<PropertyKey, unknown> = {};

  for (const property of Reflect.ownKeys(props)) {
    const value = props[property];

    if (typeof property === 'string' && property.startsWith('on')) {
      attributes[property] = waitingSourceInputs([value]) === undefined ? readSourceValue(value) : undefined;
    } else {
      attributes[property] = property === 'children' || property === 'suspend' ? value : readSourceValue(value);
    }
  }

  return createComponentValue(tag, attributes, identity, policy);
}

/**
 * Each authored boundary has stable render identity, independently of its captures. The element's
 * `key` is part of that identity: a new key is a new instance, prepared off-screen behind the
 * pending policy as a first mount is, rather than swapped into the published region.
 */
export function createSuspendedSourceValue(
  site: string,
  read: () => unknown,
  policy: SourcePresentation = {},
  inputs: () => readonly unknown[] = () => [],
  key?: unknown,
): object {
  let program = programs.get(site);

  if (program === undefined) {
    program = suspendedProgram(site);
    programs.set(site, program);
  }

  return createRenderValue(program, [read, policy, inputs], key);
}

function suspendedProgram(site: string): RenderProgram {
  return {
    suspends: { site, next: () => nextRegion++, pending: resolvePendingPresentation, own: ownSourceFrame },
    mount(values, owner) {
      const id = `${owner.id}/suspend${nextRegion++}`;
      let read = values[0] as () => unknown;
      let policy = values[1] as SourcePresentation;
      let inputs = values[2] as () => readonly unknown[];
      let previous: readonly unknown[] = [];
      let stamp = mutationTime();
      let region: ReturnType<typeof createPreparedRegion> | undefined;

      // A write to a module wakes what reads any value it derives, a request included. Without a
      // change the content is not evaluated again: content that itself writes such state would wake
      // this again each time, for ever. New values from the owner come through `update` below.
      const entity = { id, parent: owner.entity?.id ?? null, render: () => { if (changedSince(id, computation)) update(); } };
      const batch = createWriteBatch(entity);
      const computation = createComputation(batch.mark, entity);

      registerEntity(entity);
      ownCleanup(id, () => {
        computation.dispose();
        region?.dispose();
      });

      const changedInputs = (): boolean => {
        computation.begin();

        const next = inputs();
        const changed = next.length !== previous.length || next.some((value, index) => {
          return !Object.is(value, previous[index]) || mutatedSince(value, stamp);
        });

        computation.end();
        previous = next;
        if (noteReader !== null) next.forEach(noteReader);
        stamp = mutationTime();

        return changed;
      };

      const createEntry = (render: () => unknown, kind: string): PresentationEntry => {
        return presentationEntry(render, { ...owner, id, entity, batch }, `${id}/${kind}${nextRegion++}`);
      };

      changedInputs();

      // The region's comments go in a holder of its own, whose nodes it gives (`nodes`).
      region = createPreparedRegion(
        undefined,
        site,
        () => createEntry(() => read(), 'content'),
        policy.pending === undefined ? undefined : () => createEntry(() => resolvePendingPresentation(policy.pending), 'pending'),
        policy.error === undefined ? undefined : (error, retry) => createEntry(() => policy.error?.({ error, retry }), 'error'),
        policy.error === undefined && showsPage() ? askRegionAgain(id) : undefined,
      );

      function update(): void {
        if (getEntity(id) !== entity || region === undefined) {
          return;
        }

        const changed = changedInputs();

        if (region.status === 'error' && changed) {
          region.restart();
        } else {
          region.update();
        }
      }

      batch.activate();

      return {
        nodes: region.nodes(),
        update(next) {
          read = next[0] as () => unknown;
          policy = next[1] as SourcePresentation;
          inputs = next[2] as () => readonly unknown[];
          update();
        },
        dispose() {
          if (getEntity(id) === entity) {
            unregisterSubtree(id);
          }
        },
      };
    },
  };
}

/** Whether what `computation` read changed. A module derives its values again only for code that renders. */
function changedSince(id: string, computation: ReturnType<typeof createComputation>): boolean {
  const scope = createBuildScope();
  const frame = scope.enter(() => unregisterSubtree(id));
  const changed = computation.changed();
  scope.leave(frame);
  return changed;
}

/** This small entry owns only a value slot; the runtime owns staging and retry. */
function presentationEntry(read: () => unknown, owner: RenderOwner, id: string): PresentationEntry {
  // Woken by a write that changed nothing it read, it is not evaluated again, as the region is not.
  const entity: PresentationEntity = {
    id, parent: owner.entity?.id ?? null,
    render: () => { if (entity.answered === true || changedSince(id, computation)) render(); },
  };
  const batch = createWriteBatch(entity);
  const scope = createBuildScope();
  const computation = createComputation(batch.mark, entity);

  registerEntity(entity);

  // A fragment holding the slot's text; on a server, a view of that text (`createContentHolder`).
  const [slot, slotNodes] = createContentHolder({ ...owner, id, entity, batch });

  ownCleanup(id, () => {
    computation.dispose();
    slot.dispose();
  });

  function render(): void {
    if (getEntity(id) !== entity) {
      return;
    }

    entity.answered = false;
    const frame = scope.enter(() => unregisterSubtree(id));

    ownSourceFrame(frame, id);
    computation.begin();
    readPreparationScope(id, 'content', () => slot.write(read()));
    computation.end();
    scope.leave(frame);
  }

  batch.beginMount();
  render();
  batch.activate();

  return {
    nodes: slotNodes(),
    update: render,
    dispose() {
      if (getEntity(id) === entity) {
        unregisterSubtree(id);
      }
    },
  };
}
