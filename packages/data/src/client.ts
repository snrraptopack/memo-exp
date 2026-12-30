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
import { enableDataRestoration } from './restoration';
import { enableStreamingRestoration } from './stream-restoration';
import type { DataRuntime, DataRuntimeOptions, FetchFunction, FetchOptions, FetchResource, SerializedDataState, StandardSchemaV1 } from './types';

export { resumeDataHydration, cancelDataHydration } from './restoration';

let serverCapabilitiesInstalled = false;

/** Public runtimes expose every source capability on the same ownership boundary. */
export function createDataRuntime(options: DataRuntimeOptions = {}): DataRuntime {
  return exposeDataRuntime(createCoreDataRuntime(options));
}

/**
 * Lean single-shape `DataRuntime` for per-request SSR (`@auwla/server`): skips browser hydration
 * restoration and streaming-restoration allocations unless `restoreState()` is actually called,
 * avoids repeated `Object.assign` hidden-class transitions, and keeps `ReadStore` lazy.
 */
export function createServerDataRuntime(options: DataRuntimeOptions = {}): DataRuntime {
  if (!serverCapabilitiesInstalled) {
    serverCapabilitiesInstalled = true;
    installSyncFetchExecutor(executeFetchEntry);
    enableBinaryRequestBodies();
    installResourceWriter(writeFetchResource);
  }
  const environment = createFetchEnvironment(options.fetch, options.baseURL, options.webSocket);
  environment.prepareBody = prepareRequestBody;
  environment.transferIdentity = fetchTransferIdentity;
  environment.readJson = readAnswer;
  const store = new FetchStore(environment);
  let readStore: ReadStore | undefined;
  let restoredRuntime: DataRuntime | undefined;

  const runtime: DataRuntime = {
    $fetch: (<T>(
      target: string | URL | null,
      fetchOptions: FetchOptions & { readonly validate?: StandardSchemaV1 } = {},
    ) => createFetchResource<T>(store, environment, target, fetchOptions)) as FetchFunction,
    $read<T>(promise: PromiseLike<T>, replay?: () => PromiseLike<T>): FetchResource<T> {
      if (readStore === undefined) {
        readStore = new ReadStore();
        registerDataRuntimeProvider(runtime, readStore);
      }
      return createReadResource(readStore, promise, replay);
    },
    clear() {
      clearDataRuntimeSources(runtime);
    },
    settle(timeoutMs) {
      return settleDataRuntimeSources(runtime, timeoutMs);
    },
    serializeState() {
      return serializeStoreState(runtime, store);
    },
    restoreState(state: SerializedDataState) {
      if (restoredRuntime === undefined) {
        // Only materialize browser restoration structures if a server caller explicitly restores state.
        delete (runtime as Partial<DataRuntime>).restoreState;
        restoredRuntime = enableStreamingRestoration(enableDataRestoration(runtime)) as unknown as DataRuntime;
      }
      restoredRuntime.restoreState(state);
    },
  };
  registerDataRuntimeProvider(runtime, store);
  registerCoreStore(runtime, store);
  return runtime;
}

/** Add public capabilities to the same lazily created internal runtime. */
export function exposeDataRuntime(runtime: CoreDataRuntime): DataRuntime {
  installSyncFetchExecutor(executeFetchEntry);
  enableBinaryRequestBodies();
  return enableDataSerialization(enableDataReads(enableDataWrites(enableRequestEncoding(enableStreamingRestoration(enableDataRestoration(runtime))))));
}
