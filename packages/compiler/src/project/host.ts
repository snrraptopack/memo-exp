/**
 * Where a project's files come from (`wiki/compiler/project.md`).
 *
 * A project names its modules by paths relative to its root, written `./src/App.tsx`, the same
 * keys `compileModules` takes. The host turns those paths into text. A bundler plugin gives a
 * host backed by its own resolver and file cache; `fileSystemHost` reads a folder on disk.
 */
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { join, relative, sep } from 'node:path';
import { nativePackageResolver } from './packages/native';
import { isDirectory, isFile } from './paths';

export interface ProjectHost {
  /** The text of the file at a project path, or undefined when there is none. */
  readFile(path: string): string | undefined | Promise<string | undefined>;
  /**
   * Where an import points, when the default rule (relative paths, probing extensions and
   * index files) does not say: a project path, `false` for a module the project does not compile
   * (a package, or a file the bundler handles), or undefined for the default rule. Path aliases
   * (`~/lib/x`) come through here.
   */
  resolve?(specifier: string, importer: string): string | false | undefined | Promise<string | false | undefined>;
  /**
   * Whether a package the project does not compile brings in no requests of its own
   * (`makesNoSources` in `options.ts`). A host without it cannot say, and then any package may.
   */
  makesNoSources?(specifier: string, importer: string): boolean;
  /**
   * The project paths of the files under a folder, at any depth. An application lists its server
   * functions this way (`wiki/compiler/server.md`); a host without it has none.
   */
  list?(folder: string): readonly string[] | Promise<readonly string[]>;
}

/**
 * A host that reads the files under `root`. Works under Node and Bun. An import of a native
 * package resolves to the source file behind it (`packages/native.ts`), which the project then
 * compiles as its own: inside `node_modules` for an installed one, and possibly outside `root`
 * (`../packages/kit/src/index.ts`) for one linked from the workspace.
 */
export function fileSystemHost(root: string): ProjectHost {
  const packages = nativePackageResolver();
  // Package files come back by their real paths, so they are named from the root's real path.
  let realRoot: string | undefined;
  return {
    resolve(specifier, importer) {
      // Settled here, so a bundler's resolver is never asked: Vite's, from the client build,
      // warns about every server module's `node:fs` as if it were bound for the browser.
      if (runtimeBuiltin(specifier)) return false;
      const file = packages.resolve(specifier, join(root, importer));
      if (file === false || file === undefined) return file;
      realRoot ??= realpathSync.native(root);
      return projectPath(realRoot, file);
    },
    makesNoSources(specifier, importer) {
      return runtimeBuiltin(specifier) || packages.makesNoSources(specifier, join(root, importer));
    },
    readFile(path) {
      const file = join(root, path);
      // A missing file, a folder, or a path through a file (`logo.svg/index.ts`) is "no such
      // module", which the probing rule expects.
      return isFile(file) ? readFileSync(file, 'utf8') : undefined;
    },
    list(folder) {
      const directory = join(root, folder);
      if (!isDirectory(directory)) return [];
      return readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => projectPath(root, join(entry.parentPath, entry.name)))
        .sort();
    },
  };
}

/**
 * A module the runtime itself provides: `node:fs` or `fs`, `bun:sqlite`, `cloudflare:workers`.
 * The project never compiles one.
 */
function runtimeBuiltin(specifier: string): boolean {
  return /^(node|bun|cloudflare):/.test(specifier) || isBuiltin(specifier);
}

/**
 * The project path of a file on disk: `./src/App.tsx` under `root`, and `../packages/kit/src/x.ts`
 * outside it (a linked package), which the compiler's relative imports already spell that way.
 */
export function projectPath(root: string, file: string): string {
  const path = relative(root, file).split(sep).join('/');
  return path.startsWith('../') ? path : `./${path}`;
}

/** A path as the project writes it: forward slashes and a leading `./`. */
export function normalizeProjectPath(path: string): string {
  const slashes = path.replaceAll('\\', '/');
  return slashes.startsWith('./') || slashes.startsWith('../') ? slashes : `./${slashes.replace(/^\/+/, '')}`;
}
