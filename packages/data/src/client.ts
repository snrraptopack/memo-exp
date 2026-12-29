import { createCoreDataRuntime, type CoreDataRuntime } from './runtime-core';
import { enableDataSerialization } from './serialization';
import { enableDataReads } from './read-resource';
import { enableDataWrites } from './resource-writes';
import { enableRequestEncoding } from './request-encoding';
import { enableBinaryRequestBodies } from './request-binary-body';
import { executeFetchEntry } from './fetch-execution';
import { installSyncFetchExecutor } from './resource';
import { enableDataRestoration } from './restoration';
import { enableStreamingRestoration } from './stream-restoration';
import type { DataRuntime, DataRuntimeOptions } from './types';

export { resumeDataHydration, cancelDataHydration } from './restoration';

/** Public runtimes expose every source capability on the same ownership boundary. */
export function createDataRuntime(options: DataRuntimeOptions = {}): DataRuntime {
  return exposeDataRuntime(createCoreDataRuntime(options));
}

/** Add public capabilities to the same lazily created internal runtime. */
export function exposeDataRuntime(runtime: CoreDataRuntime): DataRuntime {
  installSyncFetchExecutor(executeFetchEntry);
  enableBinaryRequestBodies();
  return enableDataSerialization(enableDataReads(enableDataWrites(enableRequestEncoding(enableStreamingRestoration(enableDataRestoration(runtime))))));
}
