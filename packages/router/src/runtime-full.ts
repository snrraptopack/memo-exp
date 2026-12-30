/** Public construction exposes preparation support and synchronous browser plugins on the same route engine. */
import { createRouteRuntime as createRuntime } from './runtime';
import { createRouteManifest } from './manifest';
import { createRoutePreparationTransaction } from './preparation';
import { prepareRouteModules } from './route-modules';
import { installRouteModuleLoader } from './module-loader-slot';
import { installRoutePreparationRunner, installRedirectPathResolver } from './preparation-capability';
import { resolveRoutePath } from './path-build';
import { exposeRouteRuntime } from './runtime-controls';
import { ensureNavigationEngine } from './navigation-engine';
import {
  enableBrowserHosts,
  enableHistoryHost,
  enableNavigationHost,
  enablePageAnnouncer,
  enableScrollRestoration,
} from './plugins';
import { browserWindow, type RouteEnvironment } from './route-environment';
import type { RouteRuntime, RouteRuntimeOptions } from './runtime';
import { validateRouteMatches } from './match-validation';
import { noteOwnBasePath, noteOwnRoutes } from './own-routes';

export function createRouteRuntime(
  optionsOrEnvironment: RouteEnvironment | RouteRuntimeOptions = (browserWindow() ?? {}) as unknown as RouteEnvironment,
): RouteRuntime {
  installRoutePreparationRunner(createRoutePreparationTransaction);
  installRouteModuleLoader(prepareRouteModules);
  installRedirectPathResolver(resolveRoutePath);
  const isOptions = typeof optionsOrEnvironment === 'object' && optionsOrEnvironment !== null &&
    ('routes' in optionsOrEnvironment ||
      'resolver' in optionsOrEnvironment ||
      'environment' in optionsOrEnvironment ||
      'routeHistory' in optionsOrEnvironment ||
      'basePath' in optionsOrEnvironment ||
      'page' in optionsOrEnvironment ||
      'scroll' in optionsOrEnvironment ||
      'browserHost' in optionsOrEnvironment);
  const options: RouteRuntimeOptions = isOptions
    ? (optionsOrEnvironment as RouteRuntimeOptions)
    : { environment: optionsOrEnvironment as RouteEnvironment };
  const core = createRuntime(options, definitions => createRouteManifest(definitions).resolve, validateRouteMatches);
  ensureNavigationEngine(core);
  if (options.scroll !== false) enableScrollRestoration(core);
  if (options.browserHost === 'history') enableHistoryHost(core);
  else if (options.browserHost === 'navigation') enableNavigationHost(core);
  else if (options.browserHost !== false) enableBrowserHosts(core);
  enablePageAnnouncer(core);
  const runtime = exposeRouteRuntime(core);
  if (options.routes !== undefined || options.resolver !== undefined) noteOwnRoutes(runtime);
  if (options.basePath !== undefined) noteOwnBasePath(runtime);
  return runtime;
}
