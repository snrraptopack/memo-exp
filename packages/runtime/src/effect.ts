/**
 * Component-owned reactive effects.
 *
 * The compiler supplies a capture reader and uses the shared computation
 * collector. Effects share post-DOM scheduling, teardown ownership and async
 * cleanup generations.
 */

import { cleanup, type CleanupDisposer } from './cleanup';
import {
  getActiveEnvironment,
  has,
  invalidateEntity,
  registerEntity,
  unregisterSubtree,
  getActiveApplicationRuntime,
  runInApplicationRuntime,
  runWithApplicationRuntime,
  type EntityId,
} from './kernel';
import { createComputation } from './computation';
import { createWriteBatch } from './write-batch';
import { createBuildScope, isBuilding } from './build-scope';
import { afterRefs, hasPendingRefs } from './ref-queue';
import { mutatedSince, mutationTime, sameFields, type Fields } from './mutation-clock';

export type EffectCallback = () => void | CleanupDisposer | PromiseLike<void | CleanupDisposer>;
export type EffectCondition = () => unknown;

export interface EffectTracking {
  /** Static captures also cover reads after an await and new lexical activations. */
  readonly inputs: () => readonly unknown[];
  /** What the component reads of each of them, where the compiler knows that and it is not all. */
  readonly fields?: readonly InputFields[] | undefined;
}

/** In a list of its own: the component's object of props, a new one at each pass of its parent. */
export type InputFields = Fields | readonly [Fields] | undefined;

/** Whether an effect's input is as it was at `time`, when it was `previous`. */
function sameInput(previous: unknown, next: unknown, time: number, fields: InputFields): boolean {
  if (fields === undefined) return Object.is(previous, next) && !mutatedSince(next, time);
  if (!isPropsFields(fields)) return Object.is(previous, next) && !mutatedSince(next, time, fields);
  return sameFields(previous, next, fields[0]) && !mutatedSince(next, time, fields[0]);
}

function isPropsFields(fields: Fields | readonly [Fields]): fields is readonly [Fields] {
  return Array.isArray(fields);
}

export function registerEffect(
  id: EntityId,
  parent: EntityId | null,
  callback: EffectCallback,
  tracking?: EffectTracking,
) {
  let disposer: CleanupDisposer | undefined;
  let current = callback;
  let inputs = tracking?.inputs;
  let values: readonly unknown[] = [];
  let stamp = mutationTime();
  let ran = false;
  let running = false;
  let active = true;
  let generation = 0;
  let queued = false;
  let cancelRetry: (() => void) | undefined;
  const runtime = getActiveApplicationRuntime();
  const scope = createBuildScope(false, false, true);

  // Stable singleton ids make module reevaluation/HMR teardown-safe.
  if (has(id)) unregisterSubtree(id);

  // Server rendering records the entity so structural ownership stays
  // complete, but never executes the callback. 'defer' will replay it after
  // hydration adoption (Phase 3); until then it behaves as disabled.
  const effects = getActiveEnvironment().effects;
  const execute = effects === 'run';

  const changedInputs = (): boolean => {
    const next = inputs?.() ?? [];
    return next.length !== values.length
      || next.some((value, index) => !sameInput(values[index], value, stamp, tracking?.fields?.[index]));
  };
  const check = (): void => {
    if (!ran || computation.changed() || changedInputs()) invalidateEntity(id);
  };
  // Who writes may run in no app, or in another one: a timer or a socket's message on a native page.
  const notify = (): void => {
    if (active && !running) runInApplicationRuntime(runtime, check);
  };
  const retry = (): void => {
    if (queued || !active) return;
    queued = true;
    cancelRetry = afterRefs(() => {
      queued = false;
      if (!active) return;
      notify();
    });
  };
  const entity = {
    id,
    parent,
    phase: 'effect' as const,
    rest() {
      // A cleanup that an async run has yet to give belongs to the run that ends here (`accept`).
      generation++;
      ran = false;
      const previous = disposer;
      disposer = undefined;
      if (previous !== undefined) batch.listener(previous)();
    },
    render() {
      if (!execute) return;
      if (tracking !== undefined && (isBuilding() || hasPendingRefs())) {
        retry();
        return;
      }
      if (tracking !== undefined && ran && !computation.changed() && !changedInputs()) return;
      running = true;
      const frame = scope.enter(() => {
        // The kernel and authored catch boundaries already recover build frames.
        // Keep the effect retryable without adding an exception wrapper to output.
        running = false;
        ran = false;
        computation.end();
      });
      const run = ++generation;
      const previous = disposer;
      disposer = undefined;
      if (previous !== undefined) batch.listener(previous)();
      if (!active) {
        running = false;
        scope.leave(frame);
        return;
      }

      if (tracking !== undefined) computation.begin();
      // Capture inputs at execution, after refs and the rest of setup exist.
      inputs?.();
      const next = batch.listener(current)();
      values = inputs?.() ?? [];
      stamp = mutationTime();
      if (tracking !== undefined) computation.end();
      ran = true;
      running = false;
      scope.leave(frame);
      const accept = (value: void | CleanupDisposer): void => {
        if (value !== undefined && typeof value !== 'function') {
          throw new TypeError(`[auwla] effect '${id}' must return a cleanup function or undefined`);
        }
        if (typeof value !== 'function') return;
        if (!active || run !== generation) batch.listener(value)();
        else disposer = value;
      };
      if (next !== null && typeof next === 'object' && typeof next.then === 'function') {
        void next.then((value) => runWithApplicationRuntime(runtime, () => accept(value)));
      } else {
        accept(next as void | CleanupDisposer);
      }
    },
  };
  // It keeps depending on state it also writes (`createComputation`, `keepsOwnWrites`).
  const computation = createComputation(notify, entity, true);
  const batch = createWriteBatch(entity);
  registerEntity(entity);

  cleanup(id, () => {
    active = false;
    cancelRetry?.();
    generation++;
    computation.dispose();
    const current = disposer;
    disposer = undefined;
    if (current !== undefined) batch.listener(current)();
  });

  // Initial execution uses the same batched post-render phase as reruns.
  if (execute) invalidateEntity(id);
  return {
    update(next: EffectCallback, readInputs: EffectTracking['inputs']): void {
      current = next;
      inputs = readInputs;
      notify();
    },
  };
}
