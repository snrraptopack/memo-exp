/**
 * A project: an app's entries, a host to read its files, and the compiler options
 * (`wiki/compiler/project.md`).
 *
 * `build()` collects every module the entries reach and compiles them as one program. `update()`
 * takes the files that changed and builds again, reading only those, and says which outputs
 * changed: what a watcher rewrites, or what hot module replacement sends to the browser.
 */
import { CompileError, type CompileWarning } from '../core/diagnostics';
import type { SourceMap } from '../core/emit/source-map';
import type { InitialDelivery, InitialRender } from '../features/delivery';
import type { CompileModulesOptions } from '../options';
import { compileModulesDetailed } from '../pipeline';
import { collectModules, type CollectedModule } from './collect';
import { normalizeProjectPath, type ProjectHost } from './host';
import { routeStylesheetsOf, stylesheetsOf } from './stylesheets';
import { collectStyleSources } from './style-sources';
import { createIncrementalCache } from './incremental';

export interface ProjectOptions extends CompileModulesOptions {
  /** The modules the app starts from, as project paths (`./src/main.tsx`). */
  readonly entries: readonly string[];
  readonly host: ProjectHost;
  /**
   * Files or folders excluded from reactive compilation (`['src/visual', 'src/ambience.ts']`).
   * Imports pointing inside them are left as plain JavaScript/TypeScript for the bundler.
   */
  readonly plain?: readonly string[];
}

/** A compiled project, or the error that stopped it. Either way, the modules it reached. */
export type ProjectBuild = CompiledProject | FailedProject;

export interface CompiledProject {
  readonly ok: true;
  /** JavaScript by project path, one entry per module reached. */
  readonly output: Readonly<Record<string, string>>;
  /** Generated CSS assets by project path; normal file CSS imports stay on disk. */
  readonly css?: Readonly<Record<string, string>>;
  /** Source maps by output path, back to the authored files, when `sourceMaps` is set. */
  readonly maps?: Readonly<Record<string, SourceMap>>;
  readonly initialRender: InitialRender;
  /** Present when the page needs no browser program (`wiki/compiler/delivery.md`). */
  readonly initialDelivery?: InitialDelivery;
  /** Route components that load with their route, by key, with their module (`CompiledModules`). */
  readonly routeComponents?: Readonly<Record<string, string>>;
  /** Every full route pattern the program renders, for `.auwla/routes.d.ts` (`CompiledModules`). */
  readonly routes?: readonly string[];
  /** The `routeComponents` keys each pattern loads, for the build report (`CompiledModules`). */
  readonly routeLoads?: Readonly<Record<string, readonly string[]>>;
  /**
   * Each compiled module's authored length, in characters, by project path: what the build report
   * compares the emitted code with (`report.ts`).
   */
  readonly authoredLengths: Readonly<Record<string, number>>;
  /** Reached JS modules and source-only stylesheet dependencies (for watching). */
  readonly modules: readonly string[];
  /** The stylesheets the program imports, in the order a browser applies them (`stylesheets.ts`). */
  readonly stylesheets: readonly string[];
  /**
   * Of those, the ones each route component in `routeComponents` brings with its route, by its key
   * (`routeStylesheetsOf`). Present when one brings any.
   */
  readonly routeStylesheets?: Readonly<Record<string, readonly string[]>>;
  /** What compiles but will likely fail at run time (`CompiledModules`), for the tool to print. */
  readonly warnings?: readonly CompileWarning[];
}

export interface FailedProject {
  readonly ok: false;
  readonly error: CompileError;
  readonly modules: readonly string[];
}

export interface ProjectUpdate {
  readonly build: ProjectBuild;
  /** JavaScript modules and generated CSS assets new or different since the last successful build. */
  readonly changed: readonly string[];
  /** JavaScript modules and generated CSS assets the last build had and this one no longer reaches. */
  readonly removed: readonly string[];
}

export interface Project {
  build(): Promise<ProjectBuild>;
  /** Builds again after `paths` changed, were added or were deleted. */
  update(paths: readonly string[]): Promise<ProjectUpdate>;
}

export function createProject(options: ProjectOptions): Project {
  const { host, plain, ...compileOptions } = options;
  const entries = options.entries.map(normalizeProjectPath);

  /** Modules read so far, by path. A changed file leaves it; the next build reads it again. */
  let known = new Map<string, CollectedModule>();
  let styleSources = new Map<string, string>();
  /** Parsed/emitted module cache across incremental `update()` calls. */
  const cache = createIncrementalCache();
  /** The output of the last build that compiled, which an update compares against. */
  let previous: Readonly<Record<string, string>> = {};

  async function build(): Promise<ProjectBuild> {
    known = await collectModules(entries, host, known, options.languages, plain);
    if (pointsAtMissing(known)) {
      // A module was deleted, and an import that found it may now find another file.
      known = await collectModules(entries, host, new Map(), options.languages, plain);
    }
    const modules = new Set(known.keys());
    const missing = entries.find((entry) => !known.has(entry));
    if (missing !== undefined) {
      return {
        ok: false,
        error: new CompileError({
          what: `The entry file '${missing}' doesn't exist`,
          why: 'The build starts from its entry files and follows their imports, so without the entry there is nothing to build.',
          fix: 'Create the file, or point the entry option at the file your app starts from.',
          code: 'AW-P001',
        }, missing),
        modules: [...modules],
      };
    }
    const sources = Object.fromEntries([...known].map(([path, module]) => [path, module.text]));

    // Only an error the compiler reports is the author's; anything else is a compiler bug.
    let compiled;
    try {
      const styles = await collectStyleSources(known, host, styleSources, options.languages, modules, options.assetSources);
      styleSources = new Map(styles.sources);
      const resolveJavaScript = importsOf(known, options);
      compiled = compileModulesDetailed(sources, {
        ...compileOptions,
        entries,
        assetSources: { ...options.assetSources, ...Object.fromEntries(styles.sources) },
        resolveImport: (specifier, importer) => styles.imports.get(importer)?.get(specifier)
          ?? resolveJavaScript(specifier, importer),
        makesNoSources: (specifier, importer) => host.makesNoSources?.(specifier, importer)
          ?? options.makesNoSources?.(specifier, importer) ?? false,
        resolveStylesheet: (specifier, importer) => known.get(importer)?.stylesheets?.get(specifier)
          ?? options.resolveStylesheet?.(specifier, importer),
      }, cache);
    } catch (error) {
      if (error instanceof CompileError) return { ok: false, error, modules: [...modules] };
      throw error;
    }

    previous = { ...compiled.output, ...compiled.css };
    const routeStylesheets = routeStylesheetsOf(entries, known, compiled.routeComponents, compiled.output);
    return {
      ok: true,
      ...compiled,
      authoredLengths: Object.fromEntries(Object.keys(compiled.output).map((path) => [path, sources[path]?.length ?? 0])),
      modules: [...modules],
      stylesheets: stylesheetsOf(entries, known),
      ...(routeStylesheets === undefined ? {} : { routeStylesheets }),
    };
  }

  async function update(paths: readonly string[]): Promise<ProjectUpdate> {
    const before = previous;
    forget(paths.map(normalizeProjectPath));
    const result = await build();
    if (!result.ok) return { build: result, changed: [], removed: [] };

    const after = { ...result.output, ...result.css };
    const changed = Object.keys(after).filter((path) => before[path] !== after[path]);
    const removed = Object.keys(before).filter((path) => !(path in after));
    return { build: result, changed, removed };
  }

  /**
   * Drops what changed, so the next build reads it again. A path the project has not read may be
   * a new file, and a new file can change where any import points (`./Page` now finds
   * `./Page.tsx`), so then everything is read again. A deleted module is noticed after
   * collecting (`pointsAtMissing`).
   */
  function forget(paths: readonly string[]): void {
    if (!paths.every((path) => known.has(path) || styleSources.has(path))) {
      known = new Map();
      styleSources = new Map();
      return;
    }
    for (const path of paths) {
      known.delete(path);
      styleSources.delete(path);
    }
  }

  return { build, update };
}

/** Whether an import points at a module collecting no longer found. */
function pointsAtMissing(modules: ReadonlyMap<string, CollectedModule>): boolean {
  for (const module of modules.values()) {
    for (const target of module.imports.values()) {
      if (target !== false && !modules.has(target)) return true;
    }
  }
  return false;
}

/** Where the collected imports point, before any resolver the caller gave. */
function importsOf(
  modules: ReadonlyMap<string, CollectedModule>,
  options: CompileModulesOptions,
): NonNullable<CompileModulesOptions['resolveImport']> {
  return (specifier, importer) => {
    return modules.get(importer)?.imports.get(specifier) ?? options.resolveImport?.(specifier, importer);
  };
}
