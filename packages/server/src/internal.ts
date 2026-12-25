/** Compiler-owned rendering contracts, not application authoring helpers. */
export { createComponentPage, createServerPage, isServerPage, renderServerPage } from './page';
export { noteEventListeners } from './element-record';
export type { ServerPageDefinition, ServerPageRender } from './page';
