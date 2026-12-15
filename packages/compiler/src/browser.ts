/** Compile a project held in memory, in a browser module or Web Worker. */
import { compileProgram, moduleArtifacts, type ModuleArtifacts } from './compile-program';
import { CompileError } from './core/diagnostics';
import type { CompileModulesOptions } from './options';

// Browser tools can inspect the same binding identities as Node tools
// without pulling the Node entry or another copy of the parser into a worker.
export { inspectModules, type CompilerAnalysis } from './analysis/index';
export { mapBrowserImports } from './link/browser';

export type BrowserCompileOptions = Omit<CompileModulesOptions, 'dataDelivery' | 'routedEnvironment' | 'serverOnly'>;

/** An authored error, in plain data so a worker can post it back to the editor. */
export interface BrowserDiagnostic {
  readonly message: string;
  readonly reason: string;
  readonly path: string;
  readonly line?: number;
  readonly column?: number;
  readonly code?: string;
}

export type BrowserCompilation =
  | ({ readonly ok: true } & ModuleArtifacts)
  | { readonly ok: false; readonly diagnostics: readonly BrowserDiagnostic[] };

/** Source maps are on by default so a preview can map generated code back to the editor. */
export function compileModules(
  modules: Readonly<Record<string, string>>,
  options: BrowserCompileOptions = {},
): Promise<BrowserCompilation> {
  const client: CompileModulesOptions = {
    sourceMaps: true,
    ...options,
    dataDelivery: 'client',
    routedEnvironment: 'client',
  };

  return Promise.resolve().then(() => {
    const compiled = compileProgram(modules, client);
    return moduleArtifacts(compiled, modules, client);
  }).then(
    (artifacts): BrowserCompilation => ({ ok: true, ...artifacts }),
    (error: unknown): BrowserCompilation => {
      if (!(error instanceof CompileError)) {
        throw error;
      }

      const { message, reason, path, line, column } = error;
      const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
      return { ok: false, diagnostics: [{ message, reason, path, line, column, code }] };
    },
  );
}
