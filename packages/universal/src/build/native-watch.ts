/**
 * The native build while the app is worked on (`auwla android --watch`): it stays between two saves, so
 * a save costs what changed and not the whole app.
 *
 * - **Auwla's compiler** compiles only the modules a save reaches (`Application.update`).
 * - **The bundler** keeps every other module as it was, and leaves the code unshortened.
 *
 * It begins with a build as `buildNative` makes it, since only a finished, shortened bundle tells exactly
 * which native APIs an app uses. It then looks for them in each module a save changes, and for anything new
 * those import from a package. When it finds something the app was not given, or a save is of a file this
 * cannot follow, it begins again.
 */
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  compiledApp, fontsOf, inspectNative, lynxBundler, pageOf, stylesOf, withoutComments, writeFile, writeFonts,
  LOCALES_MODULE, PAGE_ENTRY, RUNTIME_PATH,
  type CompiledApp, type NativeBuild, type NativeBuildOptions, type RootComponent,
} from './native-build.ts';
import type { Application } from '@auwla/compiler';
import { asOnDisk } from './disk-path.ts';
import { namedLocales, neededPermissions, usedNativeApis, usesNetwork } from './native-apis.ts';
import { usedNativeElements } from './native-elements.ts';
import { pluginNames } from './native-plugins.ts';

/** A native build that stays. */
export interface NativeWatch {
  /**
   * Build the app after the files at `changed`, paths in the project, were saved. The first time, and
   * whenever it is not given, everything is built.
   */
  build(changed?: readonly string[]): Promise<NativeBuild>;
  close(): Promise<void>;
}

/**
 * Files that decide how the app is built, beside its folders. What `native.config.ts` says comes with the
 * options instead.
 */
const SETUP_FILE = /^(?:package|tsconfig[^/]*|(?!native\.)[^/]*\.config)\.[^/]+$/;

/** What stays between two builds. */
interface Warm {
  /** Bundle again, once these files have changed. */
  rebuild(changed: ReadonlySet<string>, removed: ReadonlySet<string>): Promise<void>;
  close(): Promise<void>;
  readonly application: Application;
  readonly component: RootComponent;
  /** What its own code uses of the browser (`BROWSER_PARTS`), as text to compare. What its packages use is in `found`. */
  readonly browserParts: string;
  /** What the app was found to use, which a rebuild gives again. */
  readonly found: NativeBuild;
  /** The files in the folder it works in, by their paths. */
  files: ReadonlyMap<string, string>;
  /** What the app imported from packages, and the languages it named, as everything was built. */
  readonly known: { readonly imports: ReadonlySet<string>; readonly locales: ReadonlySet<string> };
}

export function watchNative(options: NativeBuildOptions): NativeWatch {
  const root = asOnDisk(options.root);
  // Folders of its own: a build beside this one, as by `auwla build`, empties the usual ones.
  const work = join(root, '.auwla', 'native-watch');
  const outDir = `${resolve(root, options.outDir ?? 'dist/native')}-watch`;
  let warm: Warm | undefined;
  /** What was saved since the last build that worked: a mistake in one file holds up the others. */
  const unbuilt = new Set<string>();

  /** Every file the bundle is made of, with the page's entry. */
  function filesOf(app: CompiledApp, component: RootComponent, found: NativeBuild): Map<string, string> {
    return new Map([...app.files, [PAGE_ENTRY, pageOf(app, { options, component, work, network: found.network, apis: found.apis, browserParts: found.browserParts })]]);
  }

  /** Build everything, and keep what the next build needs. */
  async function begin(): Promise<NativeBuild> {
    const earlier = warm?.found;
    await close();
    unbuilt.clear();
    const { built, component, application, app, localesCode } = await inspectNative({ ...options, ...(earlier === undefined ? {} : { earlier }) });
    const files = filesOf(app, component, built);
    rmSync(work, { recursive: true, force: true });
    for (const [path, text] of files) {
      writeFile(join(work, path), text);
    }
    writeFonts(built.fonts, work, options.fontsGo);
    if (localesCode !== undefined) {
      writeFile(join(work, LOCALES_MODULE), localesCode);
    }

    const bundler = await startBundler();
    await bundler.first;
    const found = { ...built, bundle: bundler.bundle };
    const code = [...files.values()].map(withoutComments);
    const known = { imports: new Set(code.flatMap(packageImports)), locales: new Set(code.flatMap(namedLocales)) };
    warm = { ...bundler, browserParts: app.browserParts.join(), application, component, found, files, known };
    return found;
  }

  /** Bundle the folder `work`, and stay to do it again. */
  async function startBundler() {
    const name = options.name ?? 'app';
    const { rsbuild } = await lynxBundler({
      work,
      entry: join(work, PAGE_ENTRY),
      name,
      outDir,
      serverURL: options.serverURL ?? '',
      networkLog: options.networkLog === true,
      fontsInside: options.fontsGo === 'inside',
      quiet: true,
      stays: true,
    });
    // One page, so one compiler.
    const compiler = await rsbuild.createCompiler() as import('@rsbuild/core').Rspack.Compiler;

    /** Who waits for the bundle being made. */
    let finish: { resolve(): void; reject(error: Error): void } | undefined;
    const next = () => new Promise<void>((resolve, reject) => {
      finish = { resolve, reject };
    });
    const first = next();
    // It is told of each change, and follows no file itself.
    const watching = compiler.watch({ ignored: /./, aggregateTimeout: 0 }, (error, stats) => {
      if (error) {
        finish?.reject(error);
      } else if (stats?.hasErrors() === true) {
        finish?.reject(new Error(stats.toString({ preset: 'errors-only', colors: false })));
      } else {
        finish?.resolve();
      }
    });

    const close = () => new Promise<void>((resolve) => watching.close(() => compiler.close(() => resolve())));
    return {
      bundle: join(outDir, `${name}.bundle`),
      first: first.catch(async (error: unknown) => {
        await close();
        throw error;
      }),
      rebuild(changed: ReadonlySet<string>, removed: ReadonlySet<string>) {
        const done = next();
        watching.invalidateWithChangesAndRemovals(new Set(changed), new Set(removed));
        return done;
      },
      close,
    };
  }

  /** Whether a saved file is one the compiler and the bundler can be told of, rather than their setup. */
  function canFollow(path: string): boolean {
    return !SETUP_FILE.test(path)
      // Its import names the root component, which the page is built around.
      && path !== options.clientEntry.replaceAll('\\', '/').replace(/^\.\//, '')
      // One that comes or goes changes which file another module's import reads.
      && !path.includes('.native.');
  }

  /** Build what `paths` changed. Undefined when that takes a new beginning. */
  async function update(state: Warm, paths: readonly string[]): Promise<NativeBuild | undefined> {
    const { build } = await state.application.update(paths.map((path) => `./${path}`));
    const styles = stylesOf(build, root, options.clientEntry);
    const fonts = await fontsOf(styles, root);
    const app = compiledApp(build, root, styles, fonts, options.fontsGo);
    const files = filesOf(app, state.component, state.found);
    const saved = new Set(paths.map((path) => join(root, path)));
    if (fonts.some(({ path, styles = {} }) => [path, ...Object.values(styles)].some((file) => saved.has(file)))) {
      return undefined;
    }
    if (JSON.stringify(fonts) !== JSON.stringify(state.found.fonts) || app.leavesRoom !== state.found.leavesRoom || app.browserParts.join() !== state.browserParts || (app.router && !state.found.router) || (app.picksFiles && !state.found.apis.some((api) => api.name === 'files'))) {
      return undefined;
    }

    // The bundler reads the compiled modules, and what they import as it is, such as a picture.
    const changed = new Set(saved);
    const removed = new Set<string>();
    const changedCode: string[] = [];
    for (const [path, text] of files) {
      if (state.files.get(path) !== text) {
        changedCode.push(text);
        writeFile(join(work, path), text);
        changed.add(join(work, path));
      }
    }
    for (const path of state.files.keys()) {
      if (!files.has(path)) {
        rmSync(join(work, path), { force: true });
        removed.add(join(work, path));
      }
    }
    state.files = files;
    if (usesMore(withoutComments(changedCode.join('\n')), app, state)) {
      return undefined;
    }

    try {
      await state.rebuild(changed, removed);
    } catch (error) {
      // What the bundler still knows after a mistake is not certain, so the next build begins again.
      await close();
      throw error;
    }
    unbuilt.clear();
    return state.found;
  }

  /** Whether `code`, the modules a save changed, may use something the app has not been given. */
  function usesMore(code: string, app: CompiledApp, { found, known }: Warm): boolean {
    const { apis, permissions, plugins, elements, network } = found;
    return usedNativeApis(code, options.leaveOut).some((api) => !apis.includes(api))
      // Another use of one it has may need a permission more.
      || neededPermissions(apis, code).some(({ name }) => !permissions.some((has) => has.name === name))
      || pluginNames(code).some((name) => !plugins.some((plugin) => plugin.name === name))
      || usedNativeElements(code + app.madeByCall, app.usedByStyles, app.drawsText).some((element) => !elements.includes(element))
      || (!network && usesNetwork(code))
      // Another language, for an app that carries some.
      || (apis.some((api) => api.name === 'locales') && namedLocales(code).some((tag) => !known.locales.has(tag)))
      // What a package does is only told by a finished bundle.
      || packageImports(code).some((line) => !known.imports.has(line));
  }

  async function close(): Promise<void> {
    const closing = warm;
    warm = undefined;
    await closing?.close();
  }

  return {
    async build(changed) {
      const state = warm;
      if (state === undefined || changed === undefined || !changed.every(canFollow)) {
        return await begin();
      }

      changed.forEach((path) => unbuilt.add(path));
      return await update(state, [...unbuilt]) ?? await begin();
    },
    close,
  };
}

/**
 * The lines of `code` that import from a package: `import { format } from 'date-fns'`. Auwla's own are left
 * out, whose compiled imports change with every feature a module uses, but for the modules of
 * `@auwla/universal` that apps import themselves.
 */
function packageImports(code: string): string[] {
  return Array.from(code.matchAll(/^\s*(?:import|export)\b[^;"']*["']([^"'.\/][^"']*)["']/gm))
    .filter(([, name]) => (
      name !== RUNTIME_PATH
      // `forLynx` rewrites relative asset/file imports to absolute paths (`C:/...` on Windows).
      && !/^[A-Za-z]:[\\/]/.test(name!)
      && (!name!.startsWith('@auwla/') || name!.startsWith('@auwla/universal/'))
    ))
    .map(([line]) => line.trim());
}
