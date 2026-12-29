/** Source creation borrows the compiler's existing execution and cleanup owners. */
import { cleanupSites, createBuildScope, createComputation, currentBuildFrame, getExtensionStore, type BuildFrame } from '@auwla/runtime';
import { hasExternalDataSources } from './active-runtime';
import { describeModuleSource, hasModuleSources, isModuleSourceRef, sourceRef, type ModuleSourceRef } from './transparent-module';
import { isResolvedSource, rebindResolvedValueFromFactory, tryResolvedValueSnapshot } from './transparent';
import { disposeFetchResource, isFetchResource, isTransientTextSource } from './resource';
import type { ResolvedValue } from './types';

interface TransientOwner {
  ownTransient?(disposer: () => void): void;
}

interface SourceOwner {
  readonly id: string | null;
  readonly isText: boolean;
  readonly transientHost: TransientOwner | null;
  firstSource: object | null;
  sources: WeakSet<object> | null;
  firstSite: string | null;
  firstBinding: RetainedSource | null;
  bindings: Map<string, RetainedSource> | null;
}

const EMPTY_INPUTS: readonly unknown[] = [];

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
    const hostCandidate = frame.setupEntity as TransientOwner | undefined;
    const transientHost = isText && hostCandidate !== undefined && typeof hostCandidate.ownTransient === 'function'
      ? hostCandidate
      : null;
    const created: SourceOwner = {
      id: owner,
      isText,
      transientHost,
      firstSource: null,
      sources: null,
      firstSite: null,
      firstBinding: null,
      bindings: null,
    };

    setOwner(frame.owner, created);

    // Request-scoped text renders discard the whole runtime at dispose and never run imperative
    // handlers outside build frames, so registering a per-component cleanup just to clear
    // `entityOwners` would force `endTextPage` off its zero-cleanup fast path.
    if (owner !== null && !isText) {
      const entities = entityOwners();

      entities.set(owner, created);
      cleanupSites(owner, () => {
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
  let inputs: readonly unknown[];
  if (len === 0) {
    inputs = EMPTY_INPUTS;
  } else {
    const copied = new Array<unknown>(len);
    for (let i = 0; i < len; i++) {
      const input = rawInputs[i];
      if (typeof input === 'object' && input !== null) {
        const snapshot = tryResolvedValueSnapshot(input);
        copied[i] = snapshot !== undefined ? snapshot.data : input;
      } else {
        copied[i] = input;
      }
    }
    inputs = copied;
  }

  const previous = owner.bindings !== null
    ? owner.bindings.get(site)
    : (owner.firstSite === site ? owner.firstBinding ?? undefined : undefined);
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

  const retained = previous ?? { value: undefined, inputs: EMPTY_INPUTS, computation: createComputation() };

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
  if (owner.bindings !== null) {
    owner.bindings.set(site, retained);
  } else if (owner.firstSite === null || owner.firstSite === site) {
    owner.firstSite = site;
    owner.firstBinding = retained;
  } else {
    owner.bindings = new Map([[owner.firstSite, owner.firstBinding!], [site, retained]]);
    owner.firstSite = null;
    owner.firstBinding = null;
  }

  if (previous === undefined && owner.id !== null && !owner.isText) {
    cleanupSites(owner.id, () => retained.computation.dispose());
  }

  return retained.value;
}

function registerOwnedSource(owner: SourceOwner, value: object): void {
  const dispose = () => disposeFetchResource(value as unknown as import('./types').FetchResource<unknown>);
  if (owner.isText && owner.transientHost !== null && !hasExternalDataSources() && !hasModuleSources() && isTransientTextSource(value)) {
    owner.transientHost.ownTransient!(dispose);
  } else {
    cleanupSites(owner.id!, dispose);
  }
}

function attachOwnedSource(owner: SourceOwner, value: object): void {
  if (owner.id === null || !isFetchResource(value)) return;
  if (owner.sources === null) {
    if (owner.firstSource === value) return;
    if (owner.firstSource === null) {
      owner.firstSource = value;
      registerOwnedSource(owner, value);
      return;
    }
    owner.sources = new WeakSet([owner.firstSource, value]);
    registerOwnedSource(owner, value);
    return;
  }
  if (!owner.sources.has(value)) {
    owner.sources.add(value);
    registerOwnedSource(owner, value);
  }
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

    attachOwnedSource(owner, value as object);
    return;
  }

  const owner = fallback === undefined ? undefined : entityOwners().get(fallback);

  if (owner !== undefined) {
    attachOwnedSource(owner, value as object);
  }
}

/** Module descriptions stay lazy and their resources belong to the application. */
export function describeSourceValue(key: string, create: () => unknown): ModuleSourceRef {
  describeModuleSource(key, () => {
    const scope = createBuildScope();
    const frame = scope.enter();

    setOwner(frame.owner, {
      id: null,
      isText: false,
      transientHost: null,
      firstSource: null,
      sources: null,
      firstSite: null,
      firstBinding: null,
      bindings: null,
    });

    return scope.finish(frame, create()) as ResolvedValue<unknown>;
  });

  return sourceRef(key);
}
