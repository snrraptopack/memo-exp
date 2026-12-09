/** Build-tool facade for module compilation and initial HTML delivery. */
import { compileProgram, moduleArtifacts, type ModuleArtifacts } from './compile-program';
import { planInitialDelivery, planInitialRender, type InitialDelivery, type InitialRender } from './features/delivery';
import type { CompileModulesOptions } from './options';
import type { IncrementalCache } from './project/incremental';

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
  const initialRender = planInitialRender(compiled.resolved, compiled.output, options);
  const initialDelivery = planInitialDelivery(initialRender, { ...options.assetSources, ...modules });

  return {
    ...moduleArtifacts(compiled, modules, options),
    initialRender,
    ...(initialDelivery === undefined ? {} : { initialDelivery }),
  };
}
