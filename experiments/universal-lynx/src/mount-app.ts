import type { ElementRef } from '@lynx-js/type-element-api';
import { createApplicationRuntime, runWithApplicationRuntime, setScheduler } from '@auwla/runtime/client';
import { App } from '../.auwla/App.auwla';
import { attachCounterRuntime } from './counter-runtime';
import { NativeNode, nativeRuntimeDocument } from './native-tree';

export function mountApp(page: ElementRef) {
  const runtime = createApplicationRuntime(undefined, { document: nativeRuntimeDocument });
  attachCounterRuntime(runtime, __GetElementUniqueID(page));

  const host = new NativeNode(1, page);
  const root = runWithApplicationRuntime(runtime, () => {
    // Settle compiled writes before the host flushes the native controls.
    setScheduler((run) => {
      run();
    });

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
