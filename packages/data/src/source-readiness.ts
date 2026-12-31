/** Compiler readiness values describe blocked work; payloads stay ordinary data. */
import {
  createBuildScope,
  createPresentationValue,
  currentBuildFrame,
  getActiveApplicationRuntime,
  HANDLE,
  publishVersions,
  toPresentationError,
  tracking,
  trackRead,
  tryBuildScope,
  type BuildFrame,
  type BuildScope,
  type Fields,
} from '@auwla/runtime';
import {
  isResolvedSource,
  readOrTrackSourceValue,
  resolvedValueSnapshot,
  resolvedValuesError,
  retryResolvedValues,
  sourceWaits,
  sourcesNotReady,
  tryResolvedValueSnapshot,
  UnresolvedDataReadError,
} from './transparent';
import type { ResolvedValue, ResourceSnapshot } from './types';
import { knownSourceObjects, markKnownSourceObject, sourceOrigins } from './global-controllers';
import { claimCreatedSource, currentSourceFrame, isSourceComputation } from './source-scope';
import { askSourcesAgain, showsPage } from './unshown-failure';

export interface SourcePresentation {
  readonly pending?: unknown;
  readonly error?: (props: { error: unknown; retry: () => Promise<unknown> }) => unknown;
}

/** Pending presentation accepts either a render function `() => <.../>` or a direct element/node. */
export function resolvePendingPresentation(pending: unknown): unknown {
  return typeof pending === 'function' ? (pending as () => unknown)() : pending;
}

export function mergeSourcePresentation(inherited: SourcePresentation = {}, local: SourcePresentation = {}): SourcePresentation {
  return {
    pending: local.pending === undefined ? inherited.pending : local.pending,
    error: local.error === undefined ? inherited.error : local.error,
  };
}

/** The compiler keeps this result outside authored computations until they can run. */
export class WaitingSourceInputs {
  readonly [HANDLE] = true;
  constructor(readonly sources: readonly ResolvedValue<unknown>[]) {
    markKnownSourceObject(this);
  }
}

const replacements = new WeakSet<object>();
/**
 * On the frame it ran in, an evaluation that ended: the next guard there takes it. A component
 * guards each site that reads a request, one after the other, and a scope and a frame for each
 * were a fifth of what a small page's render allocated.
 */
const SPARE = Symbol('auwla:spare-evaluation');

interface EvaluationFrame {
  /** Set by the runtime (`captureBuildScope`). */
  readonly captured?: boolean;
  [SPARE]?: SourceEvaluation;
}

interface EvaluationStore {
  evaluation?: EvaluationNode;
}

/** Shared blocked-source tracking for both BuildScope-backed and lightweight synchronous evaluations. */
class EvaluationNode {
  prev: EvaluationNode | undefined;
  firstBlocked: WaitingSourceInputs | undefined;
  /** In place of the first once there are two. Empty when each was consumed (`unblock`). */
  moreBlocked: Set<WaitingSourceInputs> | undefined;

  block(waiting: WaitingSourceInputs): void {
    if (this.firstBlocked === undefined) {
      if (this.moreBlocked === undefined) {
        this.firstBlocked = waiting;
        return;
      }
      this.moreBlocked.add(waiting);
      return;
    }
    if (this.firstBlocked === waiting) return;
    if (this.moreBlocked === undefined) {
      this.moreBlocked = new Set([this.firstBlocked, waiting]);
      this.firstBlocked = undefined;
      return;
    }
    this.moreBlocked.add(waiting);
  }

  unblock(waiting: WaitingSourceInputs): void {
    if (this.firstBlocked === waiting) {
      this.firstBlocked = undefined;
      return;
    }
    this.moreBlocked?.delete(waiting);
  }
}

/** Pooled synchronous evaluation for `whenSourceInputs`, avoiding `BuildScope.enter`/`leave` overhead. */
class LightEvaluation extends EvaluationNode {
  poolNext: LightEvaluation | undefined;
}

let spareLightEval: LightEvaluation | undefined;

function drainEvaluation(evaluation: EvaluationNode): WaitingSourceInputs | undefined {
  if (evaluation.moreBlocked !== undefined && evaluation.moreBlocked.size > 0) {
    return waitingSourceInputs([...evaluation.moreBlocked]);
  }
  if (evaluation.firstBlocked !== undefined) {
    const single = evaluation.firstBlocked;
    for (let i = 0; i < single.sources.length; i++) resolvedValueSnapshot(single.sources[i]!);
    return single;
  }
  return undefined;
}

/** One guarded computation backed by a BuildScope frame (for statement builders that may throw without try/finally). */
export class SourceEvaluation extends EvaluationNode {
  readonly scope: BuildScope = createBuildScope(false, true);
  frame!: BuildFrame;
  active = false;

  open(): this {
    this.firstBlocked = undefined;
    this.moreBlocked = undefined;
    this.frame = this.scope.enter(() => {
      if (!this.active) return;
      this.active = false;
      const store = this.frame.store as EvaluationStore;
      if (store.evaluation === this) {
        store.evaluation = this.prev;
      } else {
        for (let cur = store.evaluation; cur !== undefined; cur = cur.prev) {
          if (cur.prev === this) {
            cur.prev = this.prev;
            break;
          }
        }
      }
      this.prev = undefined;
    });
    const store = this.frame.store as EvaluationStore;
    this.prev = store.evaluation;
    this.active = true;
    store.evaluation = this;
    return this;
  }
}

function surroundingEvaluation(): EvaluationNode | undefined {
  const top = currentBuildFrame();
  return top === null ? undefined : (top.store as EvaluationStore).evaluation;
}

function beginSourceEvaluationFrom(top: BuildFrame): SourceEvaluation {
  const around = top as EvaluationFrame;
  const evaluation = around[SPARE] ?? new SourceEvaluation();

  around[SPARE] = undefined;

  return evaluation.open();
}

export function beginSourceEvaluation(): SourceEvaluation | undefined {
  const top = currentSourceFrame();
  return top === null ? undefined : beginSourceEvaluationFrom(top);
}

export function recordSourceWaiting(value: WaitingSourceInputs): void {
  surroundingEvaluation()?.block(value);
}

export function consumeSourceWaiting(value: unknown): void {
  if (value instanceof WaitingSourceInputs) {
    surroundingEvaluation()?.unblock(value);
  }
}

export function finishSourceEvaluation(evaluation: SourceEvaluation | undefined): WaitingSourceInputs | undefined {
  if (evaluation === undefined) {
    return undefined;
  }

  const waiting = drainEvaluation(evaluation);
  const store = evaluation.frame.store as EvaluationStore;
  const around = evaluation.frame.previous as EvaluationFrame | null;
  const prev = evaluation.prev;

  if (evaluation.active) {
    evaluation.active = false;
    if (store.evaluation === evaluation) {
      store.evaluation = prev;
    } else {
      for (let cur = store.evaluation; cur !== undefined; cur = cur.prev) {
        if (cur.prev === evaluation) {
          cur.prev = prev;
          break;
        }
      }
    }
  }
  evaluation.prev = undefined;
  evaluation.scope.leave(evaluation.frame);
  evaluation.firstBlocked = undefined;
  evaluation.moreBlocked = undefined;

  // Code that continues later, as after an authored `await`, can come back to a captured frame.
  if (around !== null && (evaluation.frame as EvaluationFrame).captured !== true) {
    around[SPARE] = evaluation;
  }

  if (waiting !== undefined) {
    prev?.block(waiting);
  }

  return waiting;
}

/** Source identity changes retain committed presentation, never an older completion. */
export function noteSourceReplacement(previous: unknown, next: unknown, owner?: string): void {
  if (previous === next || !isResolvedSource(next)) {
    return;
  }

  claimCreatedSource(next, owner);

  if (isResolvedSource(previous) && (replacements.has(previous as object)
    || resolvedValueSnapshot(previous as ResolvedValue<unknown>).status === 'success')) {
    replacements.add(next as object);
  }
}

export interface SourceBuilderReadiness {
  waiting: WaitingSourceInputs | undefined;
  /**
   * Values it definitely builds that no later write has taken over yet;
   * absent when it builds none definitely.
   */
  builds?: number;
  /** It has completed a run (`settleSourceStep`). */
  ran?: boolean;
  /** Values it only may change that a run was seen to change (`noteSourceChange`). */
  changed?: Set<SourceBindingReadiness>;
  /** @internal Release version tracker stored directly on the step to avoid WeakMap overhead. */
  _release?: StepRelease;
}

/** Record a step's attempt: still waiting, or completed. */
export function settleSourceStep(step: SourceBuilderReadiness, waiting: WaitingSourceInputs | undefined): void {
  step.waiting = waiting;

  if (waiting === undefined) {
    step.ran = true;
  }
}

/** The builder observation saw `step` change a value it only may change. */
export function noteSourceChange(step: SourceBuilderReadiness, binding: SourceBindingReadiness): void {
  (step.changed ??= new Set()).add(binding);
}

/**
 * A later write (a handler, an effect) took `binding` over. A statement whose
 * definitely built values are all taken over counts as skipped (decisions,
 * 2026-10-19): it stops making the values it only may change wait, even if
 * replay runs it again for them.
 */
export function takeSourceBinding(binding: SourceBindingReadiness, builds: readonly SourceBuilderReadiness[]): void {
  if (binding.taken) {
    return;
  }

  binding.taken = true;

  for (const step of builds) {
    if (step.builds === undefined || step.builds === 0) {
      continue;
    }

    step.builds--;

    // No source changed, so readers of the values it may change hear of the
    // release through the step's own version (`sourceBindingInput`).
    if (step.builds === 0) {
      const release = releaseOf(step);

      release.version++;
      publishVersions([release.key]);
    }
  }
}

interface StepRelease {
  version: number;
  readonly key: object;
  readonly current: () => number;
}

function releaseOf(step: SourceBuilderReadiness): StepRelease {
  let release = step._release;

  if (release === undefined) {
    const created: StepRelease = { version: 0, key: {}, current: () => created.version };

    step._release = created;
    release = created;
  }

  return release;
}

export interface SourceBindingReadiness {
  taken: boolean;
  readonly steps: readonly SourceBuilderReadiness[];
  /** The steps that only may change it (a method call, an argument). */
  readonly possible?: readonly SourceBuilderReadiness[];
  /** Those of them that may give it another value, in a callback they pass on: `run(() => { count = 5; })`. */
  readonly reassigns?: readonly SourceBuilderReadiness[];
}

/** Whether code that is given `value` could change it. Nothing can change a string, a number, a boolean or null. */
function isChangeable(value: unknown): boolean {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

export function sourceBindingInput(value: unknown, binding: SourceBindingReadiness, ignore?: SourceBuilderReadiness): unknown {
  if (binding.taken) {
    return value;
  }

  const steps = binding.steps;
  const len = steps.length;
  if (len === 0) return value;

  // A recorded step blocks only while one of its sources is still unsettled.
  // Once they settle, the step runs again in the same update. Until then two
  // builders of one value (`let a = items.includes(…)`, `let b =
  // items.reduce(…)`) must not keep each other waiting on stale records.
  let first: ResolvedValue<unknown> | undefined;
  let more: Set<ResolvedValue<unknown>> | undefined;

  for (let i = 0; i < len; i++) {
    const step = steps[i]!;
    // A step a takeover can release is a dependency of this read.
    if (step.builds !== undefined && step !== ignore && tracking()) {
      const release = releaseOf(step);

      trackRead(release.current, undefined, release.key);
    }

    // `builds === 0`: later writes took over everything it definitely builds.
    if (step === ignore || step.waiting === undefined || step.builds === 0) {
      continue;
    }

    // A statement that only may change the value makes it wait until it has
    // run once; after that, only if a run was seen to change it (decisions,
    // 2026-10-19; the reference's `mayChange`).
    if (binding.possible?.includes(step)) {
      if (step.ran && !step.changed?.has(binding)) {
        continue;
      }

      // `filter(products, search)` waits for the products, and `search` is a string: a search field that shows it has
      // no reason to stay away until then.
      if (!isChangeable(value) && !binding.reassigns?.includes(step)) {
        continue;
      }
    }

    const sources = step.waiting.sources;
    for (let j = 0; j < sources.length; j++) {
      const source = sources[j]!;
      if (cannotBeRead(resolvedValueSnapshot(source))) {
        if (first === undefined && more === undefined) {
          first = source;
        } else if (more !== undefined) {
          more.add(source);
        } else if (first !== source) {
          more = new Set([first!, source]);
          first = undefined;
        }
      }
    }
  }

  if (more !== undefined) return new WaitingSourceInputs([...more]);
  return first === undefined ? value : new WaitingSourceInputs([first]);
}

/**
 * A source with no payload yet, or a failed one. A live read that is reconnecting keeps its last
 * value with the error beside it (`retry` in `live-multiplex.ts`): it stays readable, and
 * `$track(read).error` says it is failing.
 */
function cannotBeRead(snapshot: ResourceSnapshot<unknown>): boolean {
  return snapshot.status !== 'success' || (snapshot.error !== null && snapshot.streaming !== true);
}

export function recordSourceBuilder<T>(step: SourceBuilderReadiness, result: T): T {
  if (typeof result === 'object' && result !== null && result instanceof WaitingSourceInputs) {
    step.waiting = result;
  } else {
    step.waiting = undefined;
    step.ran = true;
  }

  return result;
}

/**
 * A statement that builds a value (`if (peer !== null) status = lastSeenText(peer.lastSeen);`): `run` once `inputs` are
 * ready. It may reach a source that they do not name, as an expression may (`onUnresolvedRead`), and then the values it
 * builds wait for that one too. It runs again from its start, after the declarations of those values.
 */
export function runSourceBuilder(step: SourceBuilderReadiness, inputs: () => readonly unknown[], run: () => void): void {
  recordSourceBuilder(step, whenSourceInputs<unknown>(inputs, run, true));
}

/**
 * Whether a component given `props` can be printed without an instance on a server
 * (`compiler/src/core/emit/flat-component.ts`): what it is given has its data, and the component
 * around it follows any it reads itself. Asked first, so that none of its calls runs for nothing.
 */
export function printsWithoutInstance(props: Readonly<Record<string, unknown>>): boolean {
  if (!isSourceComputation()) return false;
  for (const name in props) {
    const value = props[name];
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) continue;
    if (value instanceof WaitingSourceInputs || (isResolvedSource(value) && sourceWaits(value as ResolvedValue<unknown>))) return false;
  }
  return true;
}

export function sourceBuilderWaiting(inputs: () => readonly unknown[]): WaitingSourceInputs | undefined {
  return isSourceComputation() ? waitingSourceInputs(inputs()) : undefined;
}

/**
 * Status dependencies update readers without making their payload a prerequisite. A module's request that another one has
 * to come before (`describeSourceValue`) has no status yet, and waits for that one.
 */
export function sourceStatusInput(value: unknown): WaitingSourceInputs | undefined {
  if (isResolvedSource(value)) {
    try {
      resolvedValueSnapshot(value as ResolvedValue<unknown>, 'status');
    } catch (error) {
      return onUnresolvedRead(error);
    }
  }

  return undefined;
}

/**
 * A value handed on whole (`board = result`, a `$forms` action's `return result`): a request
 * moves as it is, still loading or failed, so it never makes the code wait. A value computed
 * from a request that isn't ready yet is a waiting marker, and that still waits: `seen = title`
 * runs once `title` exists.
 */
export function sourceHandedInput(value: unknown): WaitingSourceInputs | undefined {
  return value instanceof WaitingSourceInputs ? value : sourceStatusInput(value);
}

export function waitingSourceInputs(inputs: readonly unknown[]): WaitingSourceInputs | undefined {
  const len = inputs.length;
  if (len === 0) return undefined;
  let first: ResolvedValue<unknown> | undefined;
  let more: Set<ResolvedValue<unknown>> | undefined;

  for (let index = 0; index < len; index++) {
    const input = inputs[index];
    if (input === null || (typeof input !== 'object' && typeof input !== 'function')) {
      continue;
    }
    if (!knownSourceObjects.has(input)) {
      continue;
    }

    let marker = input instanceof WaitingSourceInputs ? input : undefined;
    let snapshot: ResourceSnapshot<unknown> | undefined;
    if (marker === undefined) {
      try {
        // What the guarded code reads of the data, it follows itself (`readSourceValue`).
        snapshot = tryResolvedValueSnapshot(input, 'ready');
      } catch (error) {
        // A module's request that another one has to come before (`describeSourceValue`).
        marker = onUnresolvedRead(error);
      }
    }

    if (marker !== undefined) {
      for (let i = 0; i < marker.sources.length; i++) {
        const source = marker.sources[i]!;
        resolvedValueSnapshot(source);
        if (first === undefined && more === undefined) {
          first = source;
        } else if (more !== undefined) {
          more.add(source);
        } else if (first !== source) {
          more = new Set([first!, source]);
          first = undefined;
        }
      }

      continue;
    }

    if (snapshot !== undefined && cannotBeRead(snapshot)) {
      const source = input as ResolvedValue<unknown>;
      if (first === undefined && more === undefined) {
        first = source;
      } else if (more !== undefined) {
        more.add(source);
      } else if (first !== source) {
        more = new Set([first!, source]);
        first = undefined;
      }
    }
  }

  if (more !== undefined) return new WaitingSourceInputs([...more]);
  return first === undefined ? undefined : new WaitingSourceInputs([first]);
}

const nativeArrayMap = Array.prototype.map;

/**
 * True when zero data sources exist in this process or request and `value` is a
 * plain Array with the native `map` method, allowing server `createPrintedList`
 * to skip per-row readiness wrappers when row expressions are pure parameter reads.
 */
export function plainSourceArray(value: unknown): boolean {
  return !sourceOrigins.module
    && !sourceOrigins.external
    && getActiveApplicationRuntime().state.hasRequestData !== true
    && Array.isArray(value)
    && value.map === nativeArrayMap
    && value.constructor === Array;
}

/**
 * What `compute` gives once all that `readInputs` names is ready, or what it waits for: a pending initializer and a
 * resolved undefined have different readiness.
 *
 * Each expression and statement of an app that may read a request comes through here, a hundred of them for one row of a
 * chat, and hardly any waits. So what those need is written out in this function: a native app's interpreter
 * (`packages/universal`) pays for each call, and the calls a guard made cost more than what most of them guard.
 *
 * `builds`: a statement (`runSourceBuilder`). Its inputs alone say whether it runs, and what it gives counts only where a
 * component computes.
 */
export function whenSourceInputs<T>(readInputs: () => readonly unknown[], compute: () => T, builds = false): T | WaitingSourceInputs {
  let top = currentBuildFrame();
  if (top !== null && !top.sourceOwned) top = currentSourceFrame();
  if (top === null) {
    const value = compute();
    return builds ? undefined as T : value;
  }

  // While there is no request, no input can be one, or a `WaitingSourceInputs` marker. A form can be there, and is always
  // ready. `top.store.runtime` is at hand, so asking looks up no `AsyncLocalStorage` where a server renders several pages
  // at once.
  if (!builds && !sourceOrigins.module && !sourceOrigins.external && top.store.runtime?.state.hasRequestData !== true) {
    return tryBuildScope(compute, onUnresolvedRead, top);
  }

  // Unknown callers may invoke an authored callback immediately. A blocked
  // callback result belongs to that computation; registering it invokes none.
  // Push a pooled synchronous evaluation on `top.store` instead of entering/leaving
  // a full BuildScope frame on every guarded expression.
  const store = top.store as EvaluationStore;
  const prev = store.evaluation;
  let evaluation = spareLightEval;
  if (evaluation === undefined) {
    evaluation = new LightEvaluation();
  } else {
    spareLightEval = evaluation.poolNext;
    evaluation.poolNext = undefined;
  }
  evaluation.prev = prev;
  store.evaluation = evaluation;

  let value: T | WaitingSourceInputs | undefined;
  let waiting: WaitingSourceInputs | undefined;
  try {
    const inputs = readInputs();
    let inputWaiting: WaitingSourceInputs | undefined;
    for (let index = 0; index < inputs.length; index++) {
      const input = inputs[index];
      if (input !== null && (typeof input === 'object' || typeof input === 'function') && knownSourceObjects.has(input)) {
        inputWaiting = waitingSourceInputs(inputs);
        if (inputWaiting !== undefined) evaluation.block(inputWaiting);
        break;
      }
    }

    // Reading the inputs evaluates the tests between them, in which a call may have had to wait.
    const isReady = evaluation.firstBlocked === undefined && (evaluation.moreBlocked === undefined || evaluation.moreBlocked.size === 0);
    if (builds ? inputWaiting === undefined : isReady) {
      value = tryBuildScope(compute, onUnresolvedRead, top);
      if (typeof value === 'object' && value !== null && value instanceof WaitingSourceInputs) {
        evaluation.block(value);
      }
    }

    if (evaluation.firstBlocked !== undefined || evaluation.moreBlocked !== undefined) {
      waiting = drainEvaluation(evaluation);
    }
  } finally {
    store.evaluation = prev;
    evaluation.prev = undefined;
    evaluation.firstBlocked = undefined;
    evaluation.moreBlocked = undefined;
    evaluation.poolNext = spareLightEval;
    spareLightEval = evaluation;
  }

  if (waiting !== undefined) {
    prev?.block(waiting);
    return waiting;
  }
  return value as T;
}

/**
 * `whenSourceInputs` for what a callback returns for one element of an array, where the call has a
 * guard around it (`compiler/src/features/sources/flow-plan.ts`, `rows`). Nothing in `compute`
 * waits by itself, so that guard's evaluation serves every row: it hears here what a row waits for,
 * and catches a read this one did not name.
 */
export function whenRowInputs<T>(readInputs: () => readonly unknown[], compute: () => T): T | WaitingSourceInputs {
  const waiting = waitingSourceInputs(readInputs());

  if (waiting === undefined || !isSourceComputation()) {
    return compute();
  }

  recordSourceWaiting(waiting);
  return waiting;
}

/**
 * The one runtime `catch` around authored code (`wiki/decisions.md`, 2026-11-11). A read the
 * compiler could not name (`queries[tab].name`, a class field, `map.get(key).name`, a call) reaches
 * a source with no payload yet, or a failed one, and throws. That computation waits for the source,
 * as it would for a named input (rule 8). Any other error is the program's own and is rethrown.
 * What the code left open when it threw (build frames, computations, observed calls) is restored as
 * after an authored `try` (`tryBuildScope`).
 */
function onUnresolvedRead(error: unknown, restore?: () => void): WaitingSourceInputs {
  const sources = sourcesNotReady(error);
  if (sources === undefined) throw error;
  restore?.();
  for (let index = 0; index < sources.length; index++) resolvedValueSnapshot(sources[index]!);
  return new WaitingSourceInputs(sources);
}

/** The probe and authored branch share one evaluated test, including side effects. */
export function sourceChoice(cache: unknown[], index: number, evaluate: () => unknown): unknown {
  if (!(index in cache)) {
    cache[index] = evaluate();
  }

  return cache[index];
}

/**
 * What a condition needs (`a.ok ? b.name : c.name`): what its test reads, and once that is ready, what the side it picks reads.
 *
 * The test is the app's own code. It runs here, before the code it stands in and outside that code's `catch`, so it has one
 * of its own: it too can reach a request that no input names (`onUnresolvedRead`), or call a function that waits. Then
 * there is no side to pick yet, and that is what the condition needs.
 */
export function sourceBranchInputs(
  operator: '?' | '&&' | '||' | '??',
  readTest: () => readonly unknown[],
  test: () => unknown,
  first: () => readonly unknown[],
  second: () => readonly unknown[],
): readonly unknown[] {
  const inputs = readTest();

  if (waitingSourceInputs(inputs) !== undefined) {
    return inputs;
  }

  const value = tryBuildScope(test, onUnresolvedRead);

  if (value instanceof WaitingSourceInputs) {
    return [...inputs, value];
  }

  const selected = operator === '?' || operator === '&&' ? Boolean(value)
    : operator === '||' ? !value
    : value === null || value === undefined;
  const branch = selected ? first() : second();

  // Only read, so either list will do where the other is empty.
  return branch.length === 0 ? inputs : inputs.length === 0 ? branch : inputs.concat(branch);
}

interface SwitchInputs {
  readonly test: (() => unknown) | null;
  readonly inputs: () => readonly unknown[];
  readonly body: () => readonly unknown[];
  readonly ends: boolean;
}

/** `sourceBranchInputs` for a `switch`: its cases are tested in turn until one matches, and that one's code runs. */
export function sourceSwitchInputs(
  readTest: () => readonly unknown[],
  test: () => unknown,
  cases: readonly SwitchInputs[],
): readonly unknown[] {
  const inputs = [...readTest()];

  if (waitingSourceInputs(inputs) !== undefined) {
    return inputs;
  }

  const value = tryBuildScope(test, onUnresolvedRead);

  if (value instanceof WaitingSourceInputs) {
    return [...inputs, value];
  }

  let selected = -1;

  for (const [index, entry] of cases.entries()) {
    if (entry.test === null) {
      continue;
    }

    inputs.push(...entry.inputs());

    if (waitingSourceInputs(inputs) !== undefined) {
      return inputs;
    }

    const tested = tryBuildScope(entry.test, onUnresolvedRead);

    if (tested instanceof WaitingSourceInputs) {
      return [...inputs, tested];
    }

    if (tested === value) {
      selected = index;
      break;
    }
  }

  if (selected === -1) {
    selected = cases.findIndex((entry) => entry.test === null);
  }

  for (let index = selected; index >= 0 && index < cases.length; index++) {
    const entry = cases[index]!;

    inputs.push(...entry.body());

    if (entry.ends) {
      break;
    }
  }

  return inputs;
}

/**
 * Only guarded computations unwrap handles; ordinary JavaScript values pass through. A helper that
 * waits returns a marker, which reaches here when the call was one the compiler could not name
 * (`sources[0]().name`): the read waits for the marker's sources (`onUnresolvedRead`). `fields`: as in
 * `readOrTrackSourceValue`.
 */
export function readSourceValue<T>(value: T, fields?: Fields): T {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function') || !knownSourceObjects.has(value)) {
    return value;
  }

  if (value instanceof WaitingSourceInputs) {
    if (value.sources.length > 0) throw new UnresolvedDataReadError(undefined, undefined, value.sources);
    throw new Error('[auwla] a compiler readiness guard missed a pending computation');
  }

  return readOrTrackSourceValue(value, fields);
}

/** Native patterns run once after readiness, including their defaults and rest. */
export function destructureSourceInputs(
  value: unknown,
  readInputs: () => readonly unknown[],
  compute: (value: unknown) => readonly unknown[],
  count: number,
): readonly unknown[] {
  const waiting = waitingSourceInputs([value, ...readInputs()]);

  return waiting === undefined ? compute(readSourceValue(value)) : Array.from({ length: count }, () => waiting);
}

/** Inspect data paths without invoking an authored getter during readiness checks. */
export function sourcePathInput(value: unknown, keys: readonly PropertyKey[]): unknown {
  let current = value;

  for (let index = 0; index < keys.length; index++) {
    if (current === null || (typeof current !== 'object' && typeof current !== 'function')) {
      return undefined;
    }

    if (knownSourceObjects.has(current) && (current instanceof WaitingSourceInputs || isResolvedSource(current))) {
      return current;
    }

    if (typeof current !== 'object') {
      return undefined;
    }

    const descriptor = Object.getOwnPropertyDescriptor(current, keys[index]!);

    if (descriptor === undefined || !('value' in descriptor)) {
      return undefined;
    }

    current = descriptor.value;
  }

  return current;
}

/** A consuming site alone selects loading/error UI. Derivations retain the wait. */
export function presentSourceValue(value: unknown, policy: SourcePresentation = {}): unknown {
  if (typeof value !== 'object' || value === null || !(value instanceof WaitingSourceInputs)) {
    return value;
  }

  // A JSX child owns its presentation. Its waiting text must not suspend an
  // enclosing native map that can already render the row's static structure.
  consumeSourceWaiting(value);

  const error = resolvedValuesError(value.sources);

  // Atomic preparation owns the whole subtree's policy. Nested ordinary sites
  // report their dependencies without mounting a competing fallback.
  if (getActiveApplicationRuntime().state.preparation !== undefined) {
    return undefined;
  }

  if (error !== null && policy.error === undefined) {
    if (!showsPage()) {
      throw error;
    }

    // It shows what it showed while it waited (`unshown-failure.ts`).
    askSourcesAgain(value.sources);
  } else if (error !== null) {
    const retry = () => {
      const attempt = retryResolvedValues(value.sources);

      // The error policy shows failures even when a DOM listener ignores its return value.
      // Keep the original promise for callers that explicitly await the retry.
      void attempt.catch(() => {});
      return attempt;
    };

    return createPresentationValue(() => policy.error?.({ error: toPresentationError(error), retry }));
  }

  // One whose later request failed still has its data (`setFailure`).
  const replacing = value.sources.length > 0 && value.sources.every((source) => {
    return replacements.has(source as object) || resolvedValueSnapshot(source).status === 'success';
  });

  return createPresentationValue(() => resolvePendingPresentation(policy.pending), replacing);
}

/** A selector can itself wait before it knows which branch exists. */
export function selectSourceBranch<T>(
  value: unknown,
  ready: (value: unknown) => T,
  index: number,
  policy?: SourcePresentation,
): T | { index: number; value: unknown } {
  return value instanceof WaitingSourceInputs
    ? { index, value: presentSourceValue(value, policy) }
    : ready(value);
}
