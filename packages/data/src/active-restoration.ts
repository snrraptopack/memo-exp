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
let installed = false;
type StreamModule = typeof import('./lazy-transport');
let streamModule: StreamModule | null = null;
let streamLoad: Promise<StreamModule> | null = null;
const pendingStreamOps = new WeakMap<CoreDataRuntime, Array<{ kind: 'deliver'; state: SerializedDataState } | { kind: 'end' }>>();

function runStreamOp(runtime: CoreDataRuntime, op: { kind: 'deliver'; state: SerializedDataState } | { kind: 'end' }): void {
  if (streamModule !== null) {
    if (op.kind === 'deliver') streamModule.deliverStreamedDataState(runtime, op.state);
    else streamModule.endDataStream(runtime);
    return;
  }
  const existing = fetchRestorationForRuntime(runtime) as RestoredFetchStoreInternal | undefined;
  if (existing?.streamHandler !== undefined) {
    if (op.kind === 'deliver') existing.streamHandler.deliverStreamedState(op.state);
    else existing.streamHandler.endStream();
    return;
  }
  let queue = pendingStreamOps.get(runtime);
  if (queue === undefined) pendingStreamOps.set(runtime, queue = []);
  queue.push(op);
  streamLoad ??= import('./lazy-transport').then(loaded => {
    streamModule = loaded;
    return loaded;
  });
  void streamLoad.then(loaded => {
    const queued = pendingStreamOps.get(runtime);
    if (queued === undefined) return;
    pendingStreamOps.delete(runtime);
    for (const item of queued) {
      if (item.kind === 'deliver') loaded.deliverStreamedDataState(runtime, item.state);
      else loaded.endDataStream(runtime);
    }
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
    cancelDataHydration(runtime);
    runtime.clear();
  };
}
