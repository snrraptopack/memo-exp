/**
 * Runtime package entry imported by compiler output.
 *
 * The compiler emits `import * as MD from '<runtimePath>'` and calls every
 * primitive through the `MD.` namespace, so this barrel must re-export the
 * full runtime surface. Ordinary browser entries additionally import mount;
 * reactive and emission primitives remain compiler-owned.
 *
 * The operations only the old compiler's output called (its access table,
 * event commits, state cells, setters, list keys, page binders and effect
 * registration) went with it on 2026-11-18, and its update model (dirty
 * reasons, volatile per-frame pulls, entity re-renders on demand) on 2026-11-22.
 */

export {
  register,
  registerEntity,
  unregister,
  unregisterSubtree,
  registeredIds,
  has,
  markDirty,
  invalidateEntity,
  markDirtySubtree,
  commit,
  setScheduler,
  resetScheduler,
  onCommitFinished,
  getEntity,
  createApplicationRuntime,
  getActiveApplicationRuntime,
  getExtensionStore,
  makeStore,
  makeStoresWith,
  setActiveApplicationRuntime,
  runWithApplicationRuntime,
  runSyncInApplicationRuntime,
  getActiveEnvironment,
} from './kernel';
export { createStorage } from './async-storage';
export type { ApplicationRuntime, Entity } from './kernel';
export { HANDLE, markHandle } from './handles';
export type {
  Capability,
  DocumentLike,
  RenderEnvironment,
} from './environment';
export { cleanup, cleanupSites, ownCleanup } from './cleanup';
export { readPreparationScope, releasePreparationRead } from './preparation-read';
export { createPreparedRegion } from './prepared-region';
export type { PreparedRange } from './prepared-region';
export { createContentHolder } from './content-holder';
export type { ContentHolder } from './content-holder';
export { isPageContent, acceptPageContent } from './page-content';
export type { PageContent } from './page-content';
export { registerPageComponent } from './page-bindings';
export {
  formActionField,
  formInstanceField,
  nativeFormTarget,
  registerNativeFormAction,
  type NativeFormAction,
} from './form-target';
export { formTag, setFormAction } from './server-form-action';
export { encodePageHtml, decodePageHtml, encodePageFrame, encodePageFailure, decodePageFrames } from './page-html';
export { collectRenderReadiness, isRenderReady } from './render-readiness';
export { installPageKeeper, type PageKeeper } from './page-keeper';
export { staysToLeave } from './leave-bridge';
export { installListWindows, type ListWindow, type OpenListWindow, type RowGap } from './list-window';
export type { RenderEntry, RenderOwner } from './render-value';
export type { CapturedRender } from './render-capture';
export {
  installRouteHost, installRouteTransition, readRouteTransition, type RouteTransition, type TransitionDirection, type TransitionLocation,
} from './route-transition';
export { toPresentationError, type PresentationError, type PresentationErrorKind } from './presentation-error';
export type { CleanupDisposer } from './cleanup';
export { mountRef, assignRef, refreshRef } from './refs';
export { isRefNode } from './ref-queue';
export type { RefCallback, RefValue } from './refs';
export { createEffectScope, ownedEffect, ownedCleanup, ownCleanups } from './effect-scope';
export type { EffectCallback } from './effect';

export { cloneTemplate, createTemplateCache } from './markup';
export type { TemplateNode } from './markup';
export {
  cloneView, createViewTemplate, emptyView, viewCond, viewFuse, viewLeaf, viewRegion, viewRouteSlot, viewRowList, viewSlot, viewValueBranch,
  ViewFused, ViewLeaf, ViewRows,
} from './view';
export { createPrintedList, FlatRenderList, ViewRegion } from './view-region';
export { createTextTemplate, defineFlat, defineText, endTextPage, mountTextRoot, needsView, openTextPage, textBranch, TextView } from './text-view';
export type { FlatComponent, FlatProgram, TextElement, TextPage, TextPlan, TextPrinter, TextTemplate } from './text-view';
export { ViewCond } from './view-cond';
export type { PrintedRowBuffer, ServerView, ViewDocument, ViewTemplate } from './view';
export {
  createWriteBatch, rejectConstAssignment, unchangedWrite, flushWritesBeforeAwait, resumeWritesAfterAwait,
  enterCallback, leaveCallback,
} from './write-batch';
export { createBuildScope, captureBuildScope, tryBuildScope, currentBuildFrame, isBuilding, isEffectInvocation } from './build-scope';
export {
  mutationTarget, ownedTarget, mergeFields, hasFields, deleteMutation, receiverMutationTarget, observeMutation, observeAliases, observeCompiled, constructedProxy, methodOf, calledRevocable, globalData, watchShown, noteShownChange, editArray,
} from './mutation';
export {
  watchForeign, touchedByForeign, fromForeign, touchedValues, touchedAfter, calleeOf, callHanded, constructHanded, tagHanded, templateOf, handedArguments, calledOptional, aroundHanded, enterForeignCallback,
} from './foreign';
export { watchMutationRoots, checkMutationRoots, watchSharedRoots } from './mutation-roots';
export { mutatedSince, mutationTime, noteReader, reuseRow, sameFields, type Fields } from './mutation-clock';
export { editClosedArray } from './closed-array';
export { watchStale } from './stale';
export { watchMade } from './remade';
export {
  headValue,
  selectHeadMenuItem,
  serverPageHead,
  setHeadAside,
  setHeadTarget,
  type HeadMenu,
  type HeadMenuItem,
  type HeadTag,
  type HeadTarget,
  type ServerHeadTag,
} from './head';
export { createRowCache, fromRows, mapRows } from './list-map';
export { createRowList, uneditedItems, whenQuiet } from './row-list';
export { createComputation, createSiteComputation, heldRead, noteOwnOutput, trackRead, tracking, untracked } from './computation';
export { trackEquals } from './keyed-track';
export { observeNamespace, readNamespace } from './namespace-reads';
export { beginLeaf, endLeaf } from './leaf-computation';
export { createSharedCell, createSharedWrites, type SharedCell } from './shared-writes';
export { createTakeover, openComponent, type TakeoverSlot } from './component-helpers';
export { madeAgain, type BuildStep } from './build-group';
export { namespaceReceiver, prepareRequestModuleStates, registerWaitingModuleState, requestModuleState } from './module-state';
export type { BuildScope, BuildFrame } from './build-scope';

export {
  setListener,
  setFixedListener,
  setRowListener,
  setAttributeValue,
  setClassAttribute,
  setSelectValue,
  setNumberValue,
  setInnerHtml,
  textValue,
  convertToText,
} from './setters';

export { rootNodes } from './jsx-dom';
export { placeLeaf } from './place-nodes';
export { instanceId } from './instance-id';
export { HydrationMismatchError } from './hydration-error';
export { entryRoot, mount, mountOnce } from './mount';
export { registerRootFactory, rootFactoryStore, whileApplicationMounted } from './mount-core';
export type { ApplicationLifetime } from './mount-core';
export type {
  MountableComponent,
  MountOptions,
  MountTarget,
  MountedApplication,
} from './mount';
export { setStyleProperty, setStyleValue } from './dom-values';
export { createCondRegion } from './cond';
export { setLeave, LEAVE_LIMIT, type LeaveValue } from './leave';
export {
  createRenderValue, createKeyedRenderValue, createPresentationValue, createValueSlot, createIndexedValueSlot, renderNamespace,
  childSlot, disposeSlot, valueBranch, routeSlot,
} from './render-value';
export { fuseText, disposeFused, convertShown, routeSlots } from './render-helpers';
export { mountSlot, staticProgram, staticBranch, slotBranch } from './mount-slot';
export {
  componentValue, componentSetup, createCompiledValue, createKeyedComponent, createKeyedField, createPropsCell,
  defineComponent, keepState, sameProps, sameValue, valueComponent,
} from './components';
export { createComponentValue } from './host-component';
export { publishVersions } from './computation';
export { hostSiteNotes, noteSite, noteStates, noteWrite } from './site-notes';
export { noteCodeFromText, publishGlobal, trackGlobal } from './globals';
