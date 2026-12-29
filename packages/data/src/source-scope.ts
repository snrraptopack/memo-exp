/** Source creation borrows the compiler's existing execution and cleanup owners. */
import { createBuildScope, createComputation, currentBuildFrame, getExtensionStore, ownCleanup, type BuildFrame } from '@auwla/runtime';
import { describeModuleSource, isModuleSourceRef, sourceRef, type ModuleSourceRef } from './transparent-module';
import { isResolvedSource, ownResolvedValue, rebindResolvedValueFromFactory, resolvedValueSnapshot } from './transparent';
import type { ResolvedValue } from './types';

interface SourceOwner {
  readonly id: string | null;
  readonly isText: boolean;
  sources: WeakSet<object> | null;
  bindings: Map<string, RetainedSource> | null;
}

interface RetainedSource {
  value: unknown;
  inputs: readonly unknown[];
  readonly computation: ReturnType<typeof createComputation>;
}

const SOURCE_OWNER = Symbol('auwla:source-owner');
type OwnedFrameOwner = object & { [SOURCE_OWNER]?: SourceOwner };

function ownerOf(frameOwner: object): SourceOwner | undefined {
  return (frameOwner as OwnedFrameOwner)[SOURCE_OWNER];
}

function setOwner(frameOwner: object, owner: SourceOwner): void {
  (frameOwner as OwnedFrameOwner)[SOURCE_OWNER] = owner;
}

function entityOwners(): Map<string, SourceOwner> {
  return getExtensionStore('aw:source-owners', () => new Map());
}

/** Helpers and factories inherit the component that actually invoked them. */
export function ownSourceFrame(frame: BuildFrame, owner: string | null): void {
  frame.sourceOwned = true;
  if (ownerOf(frame.owner) === undefined) {
    const isText = frame.store.runtime?.state.text !== undefined;
    const created: SourceOwner = { id: owner, isText, sources: null, bindings: null };

    setOwner(frame.owner, created);

    // Request-scoped text renders discard the whole runtime at dispose and never run imperative
    // handlers outside build frames, so registering a per-component cleanup just to clear
    // `entityOwners` would force `endTextPage` off its zero-cleanup fast path.
    if (owner !== null && !isText) {
      const entities = entityOwners();

      entities.set(owner, created);
      ownCleanup(owner, () => {
        if (entities.get(owner) === created) {
          entities.delete(owner);
        }

        created.bindings?.clear();
      });
    }
  }
}

/** Imperative callbacks keep native values while setup/replay may defer work. */
export function isSourceComputation(): boolean {
  return currentSourceFrame() !== null;
}

/** Topmost build frame when inside a source-owned computation, or null (single O(1) check). */
export function currentSourceFrame(): BuildFrame | null {
  const top = currentBuildFrame();
  if (top === null) return null;
  if (top.sourceOwned) return top;
  for (let frame: BuildFrame | null = top; frame !== null; frame = frame.previous) {
    if (ownerOf(frame.owner) !== undefined) {
      top.sourceOwned = true;
      return top;
    }
  }
  return null;
}

/** A declaration retains its holder while its request inputs change. */
export function retainSourceValue(site: string, readInputs: () => readonly unknown[], create: () => unknown): unknown {
  let owner: SourceOwner | undefined;

  for (let frame = currentBuildFrame(); frame !== null; frame = frame.previous) {
    owner = ownerOf(frame.owner);

    if (owner !== undefined) {
      break;
    }
  }

  if (owner === undefined) {
    return create();
  }

  const rawInputs = readInputs();
  const len = rawInputs.length;
  const inputs = new Array<unknown>(len);
  for (let i = 0; i < len; i++) {
    const input = rawInputs[i];
    inputs[i] = isResolvedSource(input) ? resolvedValueSnapshot(input as ResolvedValue<unknown>).data : input;
  }

  const previous = owner.bindings?.get(site);
  let same = previous !== undefined && len === previous.inputs.length;
  if (same) {
    for (let i = 0; i < len; i++) {
      if (!Object.is(inputs[i], previous!.inputs[i])) {
        same = false;
        break;
      }
    }
  }

  if (same && !previous!.computation.changed()) {
    previous!.computation.share();

    return previous!.value;
  }

  const retained = previous ?? { value: undefined, inputs: [], computation: createComputation() };

  retained.computation.begin();

  const value = create();

  retained.computation.end();
  retained.computation.share();

  if (previous !== undefined && isResolvedSource(previous.value) && isResolvedSource(value)
    && !isModuleSourceRef(previous.value) && !isModuleSourceRef(value)) {
    rebindResolvedValueFromFactory(previous.value as ResolvedValue<unknown>, () => value as ResolvedValue<unknown>);
  } else {
    retained.value = value;
  }

  retained.inputs = inputs;
  (owner.bindings ??= new Map()).set(site, retained);

  if (previous === undefined && owner.id !== null && !owner.isText) {
    ownCleanup(owner.id, () => retained.computation.dispose());
  }

  return retained.value;
}

export function captureCreatedSource<T>(create: () => T, owner?: string): T {
  const value = create();

  claimCreatedSource(value, owner);

  return value;
}

export function claimCreatedSource(value: unknown, fallback?: string): void {
  if (!isResolvedSource(value)) {
    return;
  }

  for (let frame = currentBuildFrame(); frame !== null; frame = frame.previous) {
    const owner = ownerOf(frame.owner);

    if (owner === undefined) {
      continue;
    }

    if (owner.id !== null) {
      const sources = owner.sources ??= new WeakSet();
      if (!sources.has(value as object)) {
        sources.add(value as object);
        ownCleanup(owner.id, ownResolvedValue(value as ResolvedValue<unknown>));
      }
    }

    return;
  }

  const owner = fallback === undefined ? undefined : entityOwners().get(fallback);

  if (owner !== undefined) {
    const sources = owner.sources ??= new WeakSet();
    if (!sources.has(value as object)) {
      sources.add(value as object);
      ownCleanup(owner.id!, ownResolvedValue(value as ResolvedValue<unknown>));
    }
  }
}

/** Module descriptions stay lazy and their resources belong to the application. */
export function describeSourceValue(key: string, create: () => unknown): ModuleSourceRef {
  describeModuleSource(key, () => {
    const scope = createBuildScope();
    const frame = scope.enter();

    setOwner(frame.owner, { id: null, isText: false, sources: null, bindings: null });

    return scope.finish(frame, create()) as ResolvedValue<unknown>;
  });

  return sourceRef(key);
}
