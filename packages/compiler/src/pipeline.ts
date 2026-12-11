/** Build-tool facade for module compilation and initial HTML delivery. */
import { compileProgram, moduleArtifacts, type ModuleArtifacts } from './compile-program';
import { planInitialDelivery, planInitialRender, type InitialDelivery, type InitialRender } from './features/delivery';
import type { CompileModulesOptions } from './options';
import { createIncrementalCache, type IncrementalCache } from './project/incremental';

export { compile, compileModules } from './compile-program';

export interface CompiledModules extends ModuleArtifacts {
  readonly initialRender: InitialRender;
  /** Present when the page needs no browser program: its HTML is the whole page. */
  readonly initialDelivery?: InitialDelivery;
}

/** `compileModules`, plus what the whole page ships (`wiki/compiler/delivery.md`). */
export function compileModulesDetailed(
  modules: Readonly<Record<string, string>>,
  options: CompileModulesOptions = {},
  cache?: IncrementalCache,
): CompiledModules {
  const compiled = compileProgram(modules, options, cache);
  // The run renders the server's build. A browser build compiles it with a cache of its own beside
  // this one, so a rebuild compiles again only what changed.
  const serverBuild = () => {
    const serverCache = cache === undefined ? undefined : (cache.serverRun ??= createIncrementalCache());
    return compileProgram(modules, { ...options, routedEnvironment: 'server' }, serverCache).output;
  };
  const initialRender = planInitialRender(compiled.resolved, compiled.output, options, serverBuild);
  const initialDelivery = planInitialDelivery(initialRender, { ...options.assetSources, ...modules });

  return {
    ...moduleArtifacts(compiled, modules, options),
    initialRender,
    ...(initialDelivery === undefined ? {} : { initialDelivery }),
  };
}
