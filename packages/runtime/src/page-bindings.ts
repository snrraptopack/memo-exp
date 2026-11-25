/**
 * Isolated owners for compiled page components over server-owned HTML. The old compiler's
 * binding programs (`registerCompiledPage`, with runtime-bound callbacks) went with it on
 * 2026-11-18.
 */
import {
  createApplicationRuntime,
  getActiveEnvironment,
  runWithApplicationRuntime,
  runWithRenderEnvironment,
  type ApplicationRuntime,
} from './kernel';
import { adoptRoot, carriesCreations } from './adoption';
import type { DocumentLike } from './environment';
import { registerPageBinder } from './page-content';
import { createPropsCell, valueComponent } from './components';

let pageInstances = 0;

/**
 * The compiler's page binding (`packages/compiler/src/server/pages.ts`): `component` is the
 * page module's compiled `Page<n>(inputs)`. It adopts the page's own numbered
 * HTML in an isolated runtime. Later inputs reach that same runtime through
 * the props cell, keeping local state and the mounted nodes.
 */
export function registerPageComponent(key: string, component: Function): void {
  registerPageBinder(key, (root, inputs) => {
    const compiled = valueComponent(component) as (id: string, parent: null, props: unknown) => Node;
    const cell = createPropsCell(inputs, [inputs]);
    const id = `page:${key}:${pageInstances++}`;
    const mount = (): ApplicationRuntime => {
      const runtime = createApplicationRuntime(id, getActiveEnvironment());
      try {
        runWithApplicationRuntime(runtime, () => root.replaceChildren(compiled(id, null, cell)));
        return runtime;
      } catch (error) {
        runtime.dispose();
        throw error;
      }
    };

    const runtime = runWithRenderEnvironment({
      mode: 'client-create',
      document: root.ownerDocument as unknown as DocumentLike,
      creations: undefined,
    }, () => {
      const open = root.firstChild;
      const end = root.lastChild;
      if (
        open?.nodeType === 8 && (open as Comment).data.startsWith('mmd:r:') &&
        end?.nodeType === 8 && (end as Comment).data === '/mmd' &&
        carriesCreations(open)
      ) {
        return adoptRoot(open, end, mount);
      }
      return mount();
    });

    let disposed = false;
    return {
      update(next) {
        if (!disposed) runWithApplicationRuntime(runtime, () => cell.set(next, [next]));
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        runtime.dispose();
      },
    };
  });
}
