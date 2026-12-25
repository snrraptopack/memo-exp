/**
 * Server runtime entry. The public surface matches the client runtime while
 * request/application context propagation uses the host AsyncLocalStorage.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { setStorageFactory } from './async-storage';
import { installApplicationRuntimeStorage } from './application-scope';
import { installServerViews } from './view-bridge';
import { viewContent, viewElement, viewHead, viewPrepared } from './view';

setStorageFactory(<T>() => new AsyncLocalStorage<T>(), Symbol.for('auwla:node-async-storage'));
// External compiled libraries may only read the active runtime, never enter it.
// Attach every server kernel copy before its first render read.
installApplicationRuntimeStorage();
// The runtime's own programs ship to browsers too, so they reach these through the bridge.
installServerViews({ element: viewElement, content: viewContent, head: viewHead, prepared: viewPrepared });

export * from './index';
export { classValue } from './dom-values';
export { initialBootstrapDescriptor, readInitialBootstrap } from './initial-delivery';
export type { InitialBootstrap } from './initial-delivery';
export { numberedDocument, serverCreations } from './adoption';
export type { Creations } from './adoption';
