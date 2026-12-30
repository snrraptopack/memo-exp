import { createCoreDataRuntime, registerCoreStore, type CoreDataRuntime } from './runtime-core';
import { enableDataSerialization, readAnswer, serializeStoreState } from './serialization';
import { createReadResource, enableDataReads, ReadStore } from './read-resource';
import { enableDataWrites, writeFetchResource } from './resource-writes';
import { enableRequestEncoding } from './request-encoding';
import { enableBinaryRequestBodies } from './request-binary-body';
import { executeFetchEntry } from './fetch-execution';
import { createFetchEnvironment, createFetchResource, FetchStore, installSyncFetchExecutor } from './resource';
import { prepareRequestBody } from './request';
import { fetchTransferIdentity } from './request-transfer';
import { installResourceWriter } from './resource-write-capability';
import { clearDataRuntimeSources, registerDataRuntimeProvider, settleDataRuntimeSources } from './runtime-lifetime';
import { attachDataRestoration, enableDataRestoration } from './restoration';
import { enableStreamingRestoration } from './stream-restoration';
import type { DataRuntime, DataRuntimeOptions, FetchFunction, FetchOptions, FetchResource, SerializedDataState, StandardSchemaV1 } from './types';

export { resumeDataHydration, cancelDataHydration } from './restoration';

let serverCapabilitiesInstalled = false;

/** Public runtimes expose every source capability on the same ownership boundary. */
export function createDataRuntime(options: DataRuntimeOptions = {}): DataRuntime {
  return exposeDataRuntime(createCoreDataRuntime(options));
}

class ServerDataRuntime implements DataRuntime {
  readonly $fetch: FetchFunction;
  readonly #store: FetchStore;
  #readStore: ReadStore | undefined;
  #restoreState: ((state: SerializedDataState) => void) | undefined;

  constructor(options: DataRuntimeOptions) {
    const environment = createFetchEnvironment(options.fetch, options.baseURL, options.webSocket);
    environment.prepareBody = prepareRequestBody;
    environment.transferIdentity = fetchTransferIdentity;
    environment.readJson = readAnswer;
    const store = new FetchStore(environment);
    this.#store = store;
    this.$fetch = (<T>(
      target: string | URL | null,
      fetchOptions: FetchOptions & { readonly validate?: StandardSchemaV1 } = {},
    ) => createFetchResource<T>(store, environment, target, fetchOptions)) as FetchFunction;
    registerDataRuntimeProvider(this, store);
    registerCoreStore(this, store);
  }

  $read<T>(promise: PromiseLike<T>, replay?: () => PromiseLike<T>): FetchResource<T> {
    if (this.#readStore === undefined) {
      this.#readStore = new ReadStore();
      registerDataRuntimeProvider(this, this.#readStore);
    }
    return createReadResource(this.#readStore, promise, replay);
  }

  clear(): void {
    clearDataRuntimeSources(this);
  }

  settle(timeoutMs?: number): Promise<boolean> {
    return settleDataRuntimeSources(this, timeoutMs);
  }

  serializeState(): SerializedDataState {
    return serializeStoreState(this, this.#store);
  }

  restoreState(state: SerializedDataState): void {
    if (this.#restoreState === undefined) {
      this.#restoreState = attachDataRestoration(this, this.#store);
      enableStreamingRestoration(this);
    }
    this.#restoreState(state);
  }
}

/**
 * Lean single-shape `DataRuntime` for per-request SSR (`@auwla/server`): skips browser hydration
 * restoration and streaming-restoration allocations unless `restoreState()` is actually called,
 * shares prototype methods instead of allocating 6 closures per request, and keeps `ReadStore` lazy.
 */
export function createServerDataRuntime(options: DataRuntimeOptions = {}): DataRuntime {
  if (!serverCapabilitiesInstalled) {
    serverCapabilitiesInstalled = true;
    installSyncFetchExecutor(executeFetchEntry);
    enableBinaryRequestBodies();
    installResourceWriter(writeFetchResource);
  }
  return new ServerDataRuntime(options);
}

/** Add public capabilities to the same lazily created internal runtime. */
export function exposeDataRuntime(runtime: CoreDataRuntime): DataRuntime {
  installSyncFetchExecutor(executeFetchEntry);
  enableBinaryRequestBodies();
  return enableDataSerialization(enableDataReads(enableDataWrites(enableRequestEncoding(enableStreamingRestoration(enableDataRestoration(runtime))))));
}
