/**
 * Mount a compiled app on a Lynx page, in an application runtime of its own.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { flushElementTree } from '@lynx-js/lynx-runtime/mts';
import {
  createApplicationRuntime,
  runWithApplicationRuntime,
  selectHeadMenuItem,
  setHeadTarget,
  setScheduler,
} from '@auwla/runtime/client';
import { windowHead, type WindowHead } from './head';
import { attachNativePage } from './native-runtime';
import { NativeNode, nativeRuntimeDocument } from './native-tree';

/** A compiled root component, as the native build writes it (`src/native-build.ts`). */
export type CompiledApp = (id: string, parent: string | null) => NativeNode;

export interface MountedApp {
  /** The app's root node, on the page. */
  readonly root: NativeNode;
  /**
   * Run the `onSelect` of the window menu item the host was given `id` for, as a click in the
   * menu bar does. Returns whether an item ran (a disabled or outdated one runs nothing).
   */
  selectMenuItem(id: number): boolean;
  dispose(): void;
}

/**
 * Mount `App` on `page`. `window` receives the title and the window menus the app's `<head>`
 * blocks set, each time they change (`head.ts`).
 */
export function mountApp(page: ElementRef, App: CompiledApp, window: WindowHead): MountedApp {
  const runtime = createApplicationRuntime(undefined, { document: nativeRuntimeDocument });
  attachNativePage(runtime, __GetElementUniqueID(page));

  const host = NativeNode.page(page);
  const root = runWithApplicationRuntime(runtime, () => {
    // Settle compiled writes at once, so a handler's changes are in the tree before the page
    // flushes it to the native layout (`native-tree.ts`, event listeners). A write outside a
    // handler, such as a response arriving or a timer firing, has no flush after it: one is
    // scheduled for when the current work is done.
    setScheduler((run) => {
      run();
      scheduleFlush();
    });
    setHeadTarget(windowHead(window));

    return App('app', null);
  });
  host.appendChild(root);

  return {
    root,
    selectMenuItem(id: number): boolean {
      const ran = runWithApplicationRuntime(runtime, () => selectHeadMenuItem(id));

      // Show what the item's handler changed now, as an event handler's changes are.
      flushElementTree();
      return ran;
    },
    dispose(): void {
      runtime.dispose();
      root.remove();
    },
  };
}

/** Whether a flush is already scheduled, so a burst of writes flushes once. */
let flushScheduled = false;

/**
 * Flush the element tree once the current work is done: after the promise callbacks already
 * queued, so a response's whole effect on the app is shown together.
 */
function scheduleFlush(): void {
  if (flushScheduled) {
    return;
  }

  flushScheduled = true;
  queueMicrotask(() => {
    flushScheduled = false;
    flushElementTree();
  });
}
