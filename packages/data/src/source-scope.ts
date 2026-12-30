/** Source creation borrows the compiler's existing execution and cleanup owners. */
import {
  cleanupSites, createBuildScope, createComputation, currentBuildFrame, getExtensionStore, isEffectInvocation, type BuildFrame,
} from '@auwla/runtime';
import { describeModuleSource, isModuleSourceRef, sourceRef, type ModuleSourceRef } from './transparent-module';
import { isResolvedSource, rebindResolvedValueFromFactory, tryResolvedValueSnapshot, UnresolvedDataReadError } from './transparent';
import { askingFor } from './asking';
import { disposeFetchResource, isFetchResource } from './resource';
import { WaitingSourceInputs } from './source-readiness';
import type { ResolvedValue } from './types';

interface SourceOwner {
  readonly id: string | null;
  readonly isText: boolean;
  firstSource: object | null;
  sources: WeakSet<object> | null;
  firstSite: string | null;
  firstBinding: RetainedSource | null;
  bindings: Map<string, RetainedSource> | null;
  /** The declaration whose value is being made now, if one is (`declaredValue`). */
  declaring: Declaration | null;
}

const EMPTY_INPUTS: readonly unknown[] = [];

/** A declaration that names a request. */
interface Declaration {
  /** Who asks for the requests that its value needs, until it has the value (`askSource`). */
  asker: object | undefined;
}

interface RetainedSource extends Declaration {
  value: unknown;
  /** Null until it has a value. */
  inputs: readonly unknown[] | null;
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

function createOwner(id: string | null, isText: boolean): SourceOwner {
  return {
    id,
    isText,
    firstSource: null,
    sources: null,
    firstSite: null,
    firstBinding: null,
    bindings: null,
    declaring: null,
  };
}

/** The owner of the innermost frame that has one: the component whose setup or update runs, or the module. */
function currentOwner(): SourceOwner | undefined {
  for (let frame = currentBuildFrame(); frame !== null; frame = frame.previous) {
    const owner = ownerOf(frame.owner);

    if (owner !== undefined) {
      return owner;
    }
  }

  return undefined;
}

function entityOwners(): Map<string, SourceOwner> {
  return getExtensionStore('aw:source-owners', () => new Map());
}

/** Helpers and factories inherit the component that actually invoked them. */
export function ownSourceFrame(frame: BuildFrame, owner: string | null): void {
  frame.sourceOwned = true;
  if (ownerOf(frame.owner) === undefined) {
    const isText = frame.store.runtime?.state.text !== undefined;
    const created = createOwner(owner, isText);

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

/**
 * The value a declaration gives its name. Making it can stop at a request it needs and that has no data yet
 * (`$fetch('/user/' + me().id)`), which throws or gives a waiting marker, and is tried again after the answer. Until it has
 * its request, what it asked for on the way is kept for the next try. From then on the request is its own: it moves it to
 * another address when its inputs change.
 */
function declaredValue(owner: SourceOwner, declaration: Declaration, create: () => unknown): unknown {
  const outer = owner.declaring;
  owner.declaring = declaration;
  try {
    const value = create();
    if (isResolvedSource(value)) declaration.asker = undefined;
    return value;
  } finally {
    owner.declaring = outer;
  }
}

/** A declaration retains its holder while its request inputs change. */
export function retainSourceValue(site: string, readInputs: () => readonly unknown[], create: () => unknown): unknown {
  const owner = currentOwner();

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

  const known = owner.bindings !== null
    ? owner.bindings.get(site)
    : (owner.firstSite === site ? owner.firstBinding ?? undefined : undefined);
  let same = known !== undefined && known.inputs !== null && len === known.inputs.length;
  if (same) {
    for (let i = 0; i < len; i++) {
      if (!Object.is(inputs[i], known!.inputs![i])) {
        same = false;
        break;
      }
    }
  }

  if (same && !known!.computation.changed()) {
    known!.computation.share();

    return known!.value;
  }

  // Kept before it has a value, for the next try if this one stops (`declaredValue`). What it had before is not its value
  // any more either.
  const retained = known ?? addRetained(owner, site);

  retained.inputs = null;
  retained.computation.begin();

  const value = declaredValue(owner, retained, create);

  retained.computation.end();
  retained.computation.share();

  if (isResolvedSource(retained.value) && isResolvedSource(value)
    && !isModuleSourceRef(retained.value) && !isModuleSourceRef(value)) {
    rebindResolvedValueFromFactory(retained.value as ResolvedValue<unknown>, () => value as ResolvedValue<unknown>);
  } else {
    retained.value = value;
  }

  retained.inputs = inputs;

  return retained.value;
}

function addRetained(owner: SourceOwner, site: string): RetainedSource {
  const retained: RetainedSource = { value: undefined, inputs: null, computation: createComputation(), asker: undefined };

  if (owner.bindings !== null) {
    owner.bindings.set(site, retained);
  } else if (owner.firstSite === null) {
    owner.firstSite = site;
    owner.firstBinding = retained;
  } else {
    owner.bindings = new Map([[owner.firstSite, owner.firstBinding!], [site, retained]]);
    owner.firstSite = null;
    owner.firstBinding = null;
  }

  if (owner.id !== null && !owner.isText) {
    cleanupSites(owner.id, () => retained.computation.dispose());
  }

  return retained;
}

function attachOwnedSource(owner: SourceOwner, value: object): void {
  if (owner.id === null || !isFetchResource(value)) return;
  if (owner.sources === null) {
    if (owner.firstSource === value) return;
    if (owner.firstSource === null) {
      owner.firstSource = value;
      cleanupSites(owner.id, () => disposeFetchResource(value));
      return;
    }
    owner.sources = new WeakSet([owner.firstSource, value]);
    cleanupSites(owner.id, () => disposeFetchResource(value));
    return;
  }
  if (!owner.sources.has(value)) {
    owner.sources.add(value);
    cleanupSites(owner.id, () => disposeFetchResource(value));
  }
}

export function captureCreatedSource<T>(create: () => T, owner?: string): T {
  const value = create();

  claimCreatedSource(value, owner);

  return value;
}

/**
 * A request made where it is used (`{$fetch('/me').name}`, `{$read(promise).name}`), or by a function for whoever calls it
 * (`load(id)`). A component that runs this again gets the request it has already, its failure too (`askingFor`): the reader
 * asks for no new try. What does is a handler, an effect or another component, and `retry`.
 *
 * A function called for a declaration makes that declaration's own request, which nothing else may hold (`declaredValue`).
 */
export function askSource<T>(create: () => T): T {
  const owner = isEffectInvocation() ? undefined : currentOwner();

  if (owner === undefined) {
    return captureCreatedSource(create);
  }

  const { declaring } = owner;
  const who = declaring === null ? owner : declaring.asker ??= {};

  return captureCreatedSource(() => askingFor(who, create));
}

export function claimCreatedSource(value: unknown, fallback?: string): void {
  if (!isResolvedSource(value)) {
    return;
  }

  const owner = currentOwner() ?? (fallback === undefined ? undefined : entityOwners().get(fallback));

  if (owner !== undefined) {
    attachOwnedSource(owner, value as object);
  }
}

/** A module's declaration, one in each application: what one page of a server asked for is not another's. */
function moduleDeclaration(key: string): Declaration {
  const declarations = getExtensionStore<Map<string, Declaration>>('aw:source-declarations', () => new Map());
  let declaration = declarations.get(key);
  if (declaration === undefined) declarations.set(key, declaration = { asker: undefined });
  return declaration;
}

/**
 * Module descriptions stay lazy and their resources belong to the application.
 *
 * One that needs another request first (`const team = $fetch('/teams/' + me.teamId)`) can't be made until that one has its data.
 * `create` then gives what it waits for, and a read of this one waits for the same (`waitingSourceInputs`).
 */
export function describeSourceValue(key: string, create: () => unknown): ModuleSourceRef {
  describeModuleSource(key, () => {
    const scope = createBuildScope();
    const frame = scope.enter();
    const owner = createOwner(null, false);

    setOwner(frame.owner, owner);

    const value = scope.finish(frame, declaredValue(owner, moduleDeclaration(key), create));
    if (value instanceof WaitingSourceInputs) throw new UnresolvedDataReadError(undefined, undefined, value.sources);
    return value as ResolvedValue<unknown>;
  });

  return sourceRef(key);
}
