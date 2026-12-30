/**
 * Opt-in synchronous plugins for `@auwla/data`.
 *
 * By default, compiled Auwla apps lazy-load streaming SSR restoration, multipart `FormData`
 * uploads, and binary request body hashing on demand so initial page loads stay small. Import
 * from `@auwla/data/plugins` to install any of these capabilities synchronously upfront.
 */
export { enableStreamingRestoration, deliverStreamedDataState, endDataStream } from './stream-restoration';
export { enableMultipartUploads } from './server-function-multipart';
export { enableBinaryRequestBodies } from './request-binary-body';
import { executeFetchEntry } from './fetch-execution';
import { installSyncFetchExecutor } from './resource';

/** Opt-in plugin: install the synchronous network fetch executor upfront (no lazy transport chunk). */
export function enableSyncFetchTransport(): void {
  installSyncFetchExecutor(executeFetchEntry);
}
