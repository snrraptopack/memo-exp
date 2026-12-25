/** General mount detects SSR; its installed capability owns adoption/recovery. */
import { parseRootHydrationIdentity } from './hydration-marker';
import {
  resolveMount, createApplication,
  type MountTarget, type MountableComponent, type MountOptions,
  type RootFactoryDefinition, type MountedApplication,
} from './mount-core';
export {
  registerRootFactory, rootFactoryStore, mountStore, removeNodes, resolveHost,
} from './mount-core';
export type {
  MountTarget, MountableComponent, MountOptions, RootMountContext,
  RootFactoryDefinition, MountedApplication, MountStore,
} from './mount-core';

interface HydrationRuntimeBridge {
  hydrate?(
    host: Element,
    definition: RootFactoryDefinition,
    serverRootId: string,
    options: MountOptions,
  ): MountedApplication;
}

const hydrationRuntimeBridgeKey = Symbol.for(
  'auwla:hydration-runtime-bridge',
);

function hydrationRuntimeBridge(): HydrationRuntimeBridge {
  const realm = globalThis as unknown as Record<PropertyKey, unknown>;
  const existing = realm[hydrationRuntimeBridgeKey];
  if (typeof existing === 'object' && existing !== null) {
    return existing as HydrationRuntimeBridge;
  }
  const created: HydrationRuntimeBridge = {};
  realm[hydrationRuntimeBridgeKey] = created;
  return created;
}

/**
 * Installed by the optional '@auwla/runtime/hydrate' entry. Keeping
 * the adoption machinery behind this bridge keeps it out of browser bundles
 * that only ever perform fresh client mounts.
 */
export function installHydrationRuntime(hydrate: NonNullable<HydrationRuntimeBridge['hydrate']>): void {
  hydrationRuntimeBridge().hydrate = hydrate;
}

function hydrationRootId(host: Element): string | null {
  for (let node = host.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType !== 8) continue;
    const identity = parseRootHydrationIdentity((node as Comment).data);
    if (identity !== null) return identity;
  }
  return null;
}

/** Applications a module's top-level `mount` started, by that call's key (`mountOnce`). */
const mountedOnce = new Map<string, unknown>();

/**
 * A module-level `mount(...)` under hot replacement (`compiler/src/core/resolve/mounts.ts`):
 * the first evaluation mounts; evaluating the module again after an edit returns the application
 * already on the page, whose components the hot runtime replaces in place. So `mount` can sit in
 * the component's own file (`App.auwla`) and that file still accepts its hot updates.
 */
export function mountOnce<T>(key: string, start: () => T): T {
  if (mountedOnce.has(key)) return mountedOnce.get(key) as T;
  const application = start();
  mountedOnce.set(key, application);
  return application;
}

/**
 * A module-level `mount(target, App)` in a server's build (`compiler/src/core/emit/dom.ts`): a
 * server never mounts, so this does nothing, and the target is never evaluated (it may read the
 * browser's `document`). It names the module's root, which a build's run stands in for to render
 * the page that mounts its own root (`compiler/src/features/delivery/run.ts`).
 */
export function entryRoot(_component: unknown): undefined {
  return undefined;
}

/**
 * Mount one compiled application root. A matching SSR root is adopted
 * automatically; a structural mismatch is discarded and mounted once.
 */
export function mount(
  target: MountTarget,
  component: MountableComponent,
  options: MountOptions = {},
): MountedApplication {
  const { host, definition } = resolveMount(target, component);
  const serverRootId = hydrationRootId(host);
  if (serverRootId === null) {
    return createApplication(host, definition);
  }
  const hydrate = hydrationRuntimeBridge().hydrate;
  if (hydrate === undefined) {
    // The shape of every compiler message (`compiler/src/core/diagnostics.ts`).
    console.warn(
      'auwla: warning: The page has HTML rendered by the server, but the client entry can\'t adopt it\n\n'
        + 'Why: Adopting server HTML needs the hydration runtime, which this entry doesn\'t import, so the page is rendered again in the browser.\n'
        + "Fix: Import the hydration runtime in the client entry, before `mount`: `import '@auwla/runtime/hydrate';`\n\n"
        + '[AW-W004] docs-next/reference/errors.md#aw-w004',
    );
    host.innerHTML = '';
    return createApplication(host, definition);
  }
  return hydrate(host, definition, serverRootId, options);
}
