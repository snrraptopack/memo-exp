/**
 * Single lazy-loaded browser transport & streaming chunk combining cold data subsystems:
 * - network/streaming `FetchEntry` execution (`fetch-execution.ts`)
 * - async response decoding + deploy-skew + schema validation (`response-decode.ts`, `request-exec.ts`)
 * - multipart `FormData` upload encoding (`server-function-multipart.ts`)
 * - binary `FormData` / `Blob` / `ArrayBuffer` body hashing (`request-binary-body.ts`)
 * - streaming SSR data restoration (`stream-restoration.ts`)
 *
 * Grouping these into one dynamic import prevents bundlers from fragmenting shared initial-load
 * modules into many tiny chunks while keeping all of them off the initial SSR download.
 */
export { executeFetchEntry } from './fetch-execution';
export { abortable } from './request-exec';
export { decodeResponseAsync } from './response-decode';
export { encodeMultipart } from './server-function-multipart';
export { prepareBinaryRequestBody } from './request-binary-body';
export { deliverStreamedDataState, endDataStream } from './stream-restoration';
