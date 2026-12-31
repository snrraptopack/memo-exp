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
import { recoveryHooks } from './recovery-hooks';
import { isOfLibrary, mutatedSince, mutationTime, noteReader, sameFields, type Fields } from './mutation-clock';

export type EffectCallback = () => void | CleanupDisposer | PromiseLike<void | CleanupDisposer>;
export type EffectCondition = () => unknown;

export interface EffectTracking {
  /** Static captures also cover reads after an await and new lexical activations. */
  readonly inputs: () => readonly unknown[];
  /** What the component reads of each of them, where the compiler knows that and it is not all. */
  readonly fields?: readonly InputFields[] | undefined;
}

/**
 * In a list of its own: the component's object of props, a new one at each pass of its parent. A function, which reads the
 * input: the effect only hands it on (`compiler/src/features/effects/handed.ts`).
 */
export type InputFields = Fields | readonly [Fields] | (() => unknown) | undefined;

/** Whether an effect's input is as it was at `time`, when it was `previous`. */
function sameInput(previous: unknown, next: unknown, time: number, fields: InputFields): boolean {
  if (fields === undefined || typeof fields === 'function') return Object.is(previous, next) && !mutatedSince(next, time);
  if (!isPropsFields(fields)) return Object.is(previous, next) && !mutatedSince(next, time, fields);
  return sameFields(previous, next, fields[0]) && !mutatedSince(next, time, fields[0]);
}

/** The library's objects that `value` is: one, or a list or plain object of nothing else. Null where it is anything more. */
function objectsIn(value: unknown): readonly unknown[] | null {
  if (isOfLibrary!(value)) return [value];
  if (value === null || typeof value !== 'object') return null;
  const objects = Array.isArray(value) ? [...value] : Object.getPrototypeOf(value) === Object.prototype ? Object.values(value) : [];
  return objects.length > 0 && objects.every(isOfLibrary!) ? objects : null;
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
  // Which of them the last run set up something with that lasts, by their place: a library's object, which that holds itself. An
  // edit inside it is there already, so only another object in its place makes the effect run again (`objectsIn`).
  let held: Map<number, readonly unknown[]> | null = null;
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
      || next.some((value, index) => {
        const objects = held?.get(index);
        if (objects === undefined || !Object.is(values[index], value)) return !sameInput(values[index], value, stamp, tracking?.fields?.[index]);
        const now = objectsIn(value);
        return now === null || now.length !== objects.length || now.some((object, at) => object !== objects[at]);
      });
  };
  /** Once a run gave its cleanup: which of `values` that holds. */
  const holdInputs = (): void => {
    if (isOfLibrary === null) return;
    tracking?.fields?.forEach((read, index) => {
      const objects = typeof read === 'function' ? objectsIn(values[index]) : null;
      if (objects === null) return;
      (held ??= new Map()).set(index, objects);
      computation.hold(read as () => unknown);
    });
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
      // What a library changed of what this run handed to it is this run's own edit, and does not make it run again.
      recoveryHooks.checkCrossed();
      values = inputs?.() ?? [];
      held = null;
      if (typeof next === 'function') holdInputs();
      if (noteReader !== null) for (const [index, value] of values.entries()) if ((held as Map<number, unknown> | null)?.has(index) !== true) noteReader(value);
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
