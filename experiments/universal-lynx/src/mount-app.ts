/**
 * Mount a compiled app on a Lynx page, in an application runtime of its own.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import {
  createApplicationRuntime,
  runWithApplicationRuntime,
  setHeadTarget,
  setScheduler,
} from '@auwla/runtime/client';
import { windowTitle } from './head';
import { attachNativePage } from './native-runtime';
import { NativeNode, nativeRuntimeDocument } from './native-tree';

/** A compiled `App` component, as the build writes it (`build/build-apps.ts`). */
export type CompiledApp = (id: string, parent: string | null) => NativeNode;

export interface MountedApp {
  /** The app's root node, on the page. */
  readonly root: NativeNode;
  dispose(): void;
}

/**
 * Mount `App` on `page`. `onTitle` receives the window title the app's `<head>` sets, and `null`
 * once none does.
 */
export function mountApp(page: ElementRef, App: CompiledApp, onTitle: (title: string | null) => void): MountedApp {
  const runtime = createApplicationRuntime(undefined, { document: nativeRuntimeDocument });
  attachNativePage(runtime, __GetElementUniqueID(page));

  const host = NativeNode.page(page);
  const root = runWithApplicationRuntime(runtime, () => {
    // Settle compiled writes at once, so a handler's changes are in the tree before the page
    // flushes it to the native layout (`native-tree.ts`, event listeners).
    setScheduler((run) => {
      run();
    });
    setHeadTarget(windowTitle(onTitle));

    return App('app', null);
  });
  host.appendChild(root);

  return {
    root,
    dispose(): void {
      runtime.dispose();
      root.remove();
    },
  };
}
