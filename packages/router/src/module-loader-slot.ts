/** Minimal slot for the lazy route module loader so `route-modules.ts` does not pull `preparation-capability.ts`. */
import type { RouteMatch } from './types';

export type ModuleLoader = (matches: readonly RouteMatch[], signal: AbortSignal) => Promise<void>;

let loadModules: ModuleLoader | undefined;

export function installRouteModuleLoader(loader: ModuleLoader): void {
  loadModules = loader;
}

export function getRouteModuleLoader(): ModuleLoader | undefined {
  return loadModules;
}
