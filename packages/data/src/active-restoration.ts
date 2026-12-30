/** Optional SSR handoff, installed before requests materialize. */
import {getExtensionStore} from '@auwla/runtime';
import {getActiveDataRuntime, installActiveRuntimeInitializer} from './active-runtime';
import {enableDataRestoration, resumeDataHydration, cancelDataHydration, type RestoredFetchStoreInternal} from './restoration';
import {fetchRestorationForRuntime, type CoreDataRuntime} from './runtime-core';
import type {SerializedDataState} from './types';

interface ActiveDataRuntimeBridge {
  restoreState?(state: unknown): void;
  completeHydration?(): void;
  cancelHydration?(): void;
  deliverStreamedState?(state: unknown): void;
  endStream?(): void;
  pendingState?: unknown;
}
type StreamOp = { kind: 'deliver'; state: SerializedDataState } | { kind: 'end' };
interface PendingStreamQueue {
  readonly generation: number;
  readonly restorationGeneration: number;
  readonly ops: StreamOp[];
}
let installed = false;
type StreamModule = typeof import('./lazy-transport');
let streamModule: StreamModule | null = null;
let streamLoad: Promise<StreamModule> | null = null;
const pendingStreamOps = new WeakMap<CoreDataRuntime, PendingStreamQueue>();
const streamGeneration = new WeakMap<CoreDataRuntime, number>();

function isQueueCurrent(runtime: CoreDataRuntime, queue: PendingStreamQueue): boolean {
  if ((streamGeneration.get(runtime) ?? 0) !== queue.generation) return false;
  const current = fetchRestorationForRuntime(runtime) as RestoredFetchStoreInternal | undefined;
  return (current?.generation ?? -1) === queue.restorationGeneration;
}

function applyStreamOp(loaded: StreamModule, runtime: CoreDataRuntime, op: StreamOp): void {
  if (op.kind === 'deliver') loaded.deliverStreamedDataState(runtime, op.state);
  else loaded.endDataStream(runtime);
}

function runStreamOp(runtime: CoreDataRuntime, op: StreamOp): void {
  if (streamModule !== null) {
    const queued = pendingStreamOps.get(runtime);
    if (queued !== undefined) {
      pendingStreamOps.delete(runtime);
      if (isQueueCurrent(runtime, queued)) {
        for (const item of queued.ops) applyStreamOp(streamModule, runtime, item);
      }
    }
    applyStreamOp(streamModule, runtime, op);
    return;
  }
  const existing = fetchRestorationForRuntime(runtime) as RestoredFetchStoreInternal | undefined;
  if (existing?.streamHandler !== undefined) {
    const queued = pendingStreamOps.get(runtime);
    if (queued !== undefined) {
      pendingStreamOps.delete(runtime);
      if (isQueueCurrent(runtime, queued)) {
        for (const item of queued.ops) {
          if (item.kind === 'deliver') existing.streamHandler.deliverStreamedState(item.state);
          else existing.streamHandler.endStream();
        }
      }
    }
    if (op.kind === 'deliver') existing.streamHandler.deliverStreamedState(op.state);
    else existing.streamHandler.endStream();
    return;
  }
  const gen = streamGeneration.get(runtime) ?? 0;
  const restorationGen = existing?.generation ?? -1;
  let queue = pendingStreamOps.get(runtime);
  const needsFlush = queue === undefined || queue.generation !== gen || queue.restorationGeneration !== restorationGen;
  if (needsFlush) {
    queue = { generation: gen, restorationGeneration: restorationGen, ops: [] };
    pendingStreamOps.set(runtime, queue);
  }
  queue!.ops.push(op);
  if (!needsFlush) return;
  const expected = queue!;
  streamLoad ??= import('./lazy-transport').then(loaded => {
    streamModule = loaded;
    return loaded;
  });
  void streamLoad.then(loaded => {
    if (pendingStreamOps.get(runtime) !== expected) return;
    pendingStreamOps.delete(runtime);
    if (!isQueueCurrent(runtime, expected)) return;
    for (const item of expected.ops) applyStreamOp(loaded, runtime, item);
  });
}

/** Default compiler output and public APIs preserve the standalone hydrate API. */
export function installActiveDataRestoration(): void {
  if (installed) return;
  installed = true;
  const bridge = getExtensionStore<ActiveDataRuntimeBridge>('aw:data-runtime-active', () => ({}));
  installActiveRuntimeInitializer(runtime => {
    const restored = enableDataRestoration(runtime);
    if (bridge.pendingState !== undefined) {
      const state = bridge.pendingState;
      delete bridge.pendingState;
      restored.restoreState(state as SerializedDataState);
    }
  });
  bridge.restoreState = state => {
    enableDataRestoration(getActiveDataRuntime()).restoreState(state as SerializedDataState);
  };
  bridge.completeHydration = () => resumeDataHydration(getActiveDataRuntime());
  bridge.deliverStreamedState = state => runStreamOp(getActiveDataRuntime(), { kind: 'deliver', state: state as SerializedDataState });
  bridge.endStream = () => runStreamOp(getActiveDataRuntime(), { kind: 'end' });
  bridge.cancelHydration = () => {
    const runtime = getActiveDataRuntime();
    // Invalidate any stream chunks queued while `lazy-transport` is still loading.
    streamGeneration.set(runtime, (streamGeneration.get(runtime) ?? 0) + 1);
    pendingStreamOps.delete(runtime);
    cancelDataHydration(runtime);
    runtime.clear();
  };
}
