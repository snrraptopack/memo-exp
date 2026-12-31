/**
 * Mount a compiled app on a Lynx page, in an application runtime of its own.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import {
  commit,
  createApplicationRuntime,
  makeStoresWith,
  runWithApplicationRuntime,
  selectHeadMenuItem,
  setActiveApplicationRuntime,
  setHeadTarget,
  setScheduler,
  unregisterSubtree,
  type ApplicationRuntime,
} from '@auwla/runtime/client';
import { flushPage, pageMounted, prepareFlush } from './tree/flush';
import { windowHead, type WindowHead } from './pages/head';
import { attachNativePage } from './native-runtime';
import { NativeNode, nativeRuntimeDocument } from './tree/native-tree';
import { afterMicrotasks } from './web-platform/microtasks';
import { madeForPage, pageBegins } from './web-platform/weak-map';

/** A compiled root component, as the native build writes it (`src/build/native-build.ts`). */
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

/** An app on its page, before it is mounted. */
export interface PreparedApp {
  /**
   * Load the app's modules, and give what `load` gives. A module's own `$effect` belongs to the app that is active as the
   * module runs, so they load in this one: in none, they would run once and never again.
   */
  load<T>(load: () => T): T;
  /**
   * Mount `App`. `beforeMount` gets the app's runtime just before that. Where the app fails as it is made, `mayTryAgain`
   * says whether something has changed by which it may not fail the next time, and then it is made once more.
   */
  mount(App: CompiledApp, beforeMount?: (runtime: ApplicationRuntime) => void, mayTryAgain?: () => boolean): MountedApp;
}

/**
 * Prepare `page` for an app. `window` receives the title and the window menus the app's `<head>` blocks set, each time
 * they change (`head.ts`).
 */
export function prepareApp(page: ElementRef, window: WindowHead): PreparedApp {
  makeStoresWith(madeForPage);
  const runtime = createApplicationRuntime(undefined, { document: nativeRuntimeDocument });
  // A page has one app, so what runs past an `await`, where nothing says whose code it is, is this one's.
  setActiveApplicationRuntime(runtime);
  attachNativePage(runtime, __GetElementUniqueID(page));
  const host = NativeNode.page(page);
  runWithApplicationRuntime(runtime, () => {
    // Writes settle together once the code that made them is done, as in a browser, and are then
    // shown. Settling each at once would let one update start inside another. A handler does not
    // wait for this: its writes settle as it ends (`native-tree.ts`, event listeners).
    setScheduler((run) => {
      queueMicrotask(() => {
        try {
          run();
        } finally {
          scheduleFlush();
        }
      });
    });
    setHeadTarget(windowHead(window));
  });

  return {
    load: (load) => runWithApplicationRuntime(runtime, load),
    mount(App, beforeMount, mayTryAgain) {
      pageBegins();
      beforeMount?.(runtime);
      try {
        return mountIn(runtime, host, App);
      } catch (error) {
        if (host.childNodes.length > 0 || mayTryAgain?.() !== true) {
          throw error;
        }
        runWithApplicationRuntime(runtime, () => unregisterSubtree(ROOT));
        return mountIn(runtime, host, App);
      }
    },
  };
}

/** The id of the root component. */
const ROOT = 'app';

function mountIn(runtime: ApplicationRuntime, host: NativeNode, App: CompiledApp): MountedApp {
  const root = runWithApplicationRuntime(runtime, () => App(ROOT, null));
  // An app may begin with more than one element, or with a `<Group>` whose content comes later.
  const top = root.nodeName === '#document-fragment' ? host : root;
  host.appendChild(root);
  prepareFlush();
  pageMounted();

  return {
    root: top,
    selectMenuItem(id: number): boolean {
      const ran = runWithApplicationRuntime(runtime, () => {
        const found = selectHeadMenuItem(id);
        commit();
        return found;
      });

      // Show what the item's handler changed now, as an event handler's changes are.
      flushPage();
      return ran;
    },
    dispose(): void {
      pageMounted(false);
      runtime.dispose();
      host.replaceChildren();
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
    // With what the effects do that these writes led to.
    afterMicrotasks(() => {
      flushScheduled = false;
      flushPage();
    });
  });
}
