/**
 * Server runtime entry. The public surface matches the client runtime while
 * request/application context propagation uses the host AsyncLocalStorage.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { setStorageFactory } from './async-storage';
import { installApplicationRuntimeStorage } from './application-scope';
import { getActiveApplicationRuntime } from './kernel';
import { installServerViews } from './view-bridge';
import { watchWrites } from './write-epoch';
import { viewContent, viewElement, viewHead, viewPrepared } from './view';

setStorageFactory(<T>() => new AsyncLocalStorage<T>(), Symbol.for('auwla:node-async-storage'));
// External compiled libraries may only read the active runtime, never enter it.
// Attach every server kernel copy before its first render read.
installApplicationRuntimeStorage();
// The runtime's own programs ship to browsers too, so they reach these through the bridge.
installServerViews({ element: viewElement, content: viewContent, head: viewHead, prepared: viewPrepared });
// What a page written as text wrote before a write may be out of date.
watchWrites(() => {
  const { text } = getActiveApplicationRuntime().state;
  if (text !== undefined) text.clock++;
});

export * from './index';
export { classValue } from './dom-values';
export { isAriaAttribute, isHtmlBooleanAttribute } from './html-attributes';
export { initialBootstrapDescriptor, readInitialBootstrap } from './initial-delivery';
export type { InitialBootstrap } from './initial-delivery';
export { numberedDocument } from './adoption';
export { serverCreations } from './adoption-server';
export type { Creations } from './adoption';
export { NEXT_ROW, TextNumbers } from './text-numbers';
export { runSyncInApplicationRuntime } from './kernel';
