/**
 * The runtime module the Lynx build's compiled code imports (its `runtimePath`, see
 * `src/build/native-build.ts`).
 *
 * It is Auwla's own client runtime with one thing replaced: compiled templates become native
 * nodes (`native-markup.ts`) instead of DOM nodes. Everything else is the runtime's own code working
 * on that tree: state, derived values, listeners and their batches, attribute writes, lists,
 * conditions, component cleanup and the page head.
 */
export * from '@auwla/runtime/client';

// Which Lynx page each application runtime renders on (`mount-app.ts`), kept by the tree.
export { attachNativePage } from './tree/native-tree';
export { cloneTemplate, createTemplateCache } from './tree/native-markup';
