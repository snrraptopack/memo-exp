/**
 * What the dev server doesn't send when it is asked for by address.
 *
 * Vite serves any file of the project folder, and that folder also holds the server's code and,
 * with SQLite, the app's data. No page asks for them, but whoever can reach the dev server could:
 * with `--host`, that is everyone on the network. A build has none of this, as only `dist/client`
 * is served.
 *
 * Vite sends a file in two ways, and each is asked here:
 * - as it is on disk, which `hideServerFiles` answers before Vite does;
 * - as a module, which the plugin's `load` hook refuses (`refuseServerFile`). Only there is it
 *   known which file Vite found for an address: `/server` may be `server/index.ts`, and
 *   `secret.js` may be `secret.ts`.
 */
import { realpathSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, resolve } from 'node:path';
import type { ViteDevServer } from 'vite';
import { normalizeFile } from './paths';

/** SQLite files, and the ones it keeps beside them while the database is open. */
const DATABASE = /\.(?:db|db3|sqlite|sqlite3)(?:-(?:wal|shm|journal))?$/i;
const STYLESHEET = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss)$/i;
const SCRIPT = /\.[cm]?[jt]sx?$/i;

export interface ServerFileOptions {
  /** The server entry, as an absolute path. */
  readonly entry: string;
  /** The folders that hold the server's code: its own, and the one a build writes it to. */
  readonly folders: readonly string[];
  /** The built client's folder, which is inside the built server's and is public. */
  readonly builtClient: string;
  /** The files of the last client program that compiled, as absolute paths. None if it failed. */
  browserFiles(): Promise<ReadonlySet<string>>;
}

export interface ServerFiles {
  /** Whether the dev server keeps this file to itself. */
  withheld(file: string): Promise<boolean>;
}

export function createServerFiles(server: ViteDevServer, options: ServerFileOptions): ServerFiles {
  const folders = options.folders.flatMap(namesOf).map(folder => `${comparable(folder)}/`);
  const builtClient = namesOf(options.builtClient).map(folder => `${comparable(folder)}/`);
  const entries = namesOf(options.entry).map(comparable);

  const isServerFile = (file: string): boolean => {
    const path = comparable(file);
    if (DATABASE.test(path)) return true;
    // `server.js` beside `server.ts` is the same code. `server.css` is not.
    if (entries.some(entry => path === entry || (SCRIPT.test(path) && withoutExtension(path) === withoutExtension(entry)))) return true;
    if (builtClient.some(folder => path.startsWith(folder))) return false;
    if (!folders.some(folder => path.startsWith(folder))) return false;
    // A page the server renders may use a stylesheet or an image from here. Vite counts text files
    // as assets too, but here one is data, such as the prompt of a model.
    return !STYLESHEET.test(path) && (path.endsWith('.txt') || !server.config.assetsInclude(path));
  };

  /**
   * Whether the browser's own code uses the file, so the browser may have it. The components of an
   * interactive server page can be in the server folder (`wiki/compiler/server.md`), and a page can
   * import a database for SQLite in the browser.
   */
  const isBrowserFile = async (names: readonly string[]): Promise<boolean> => {
    const browser = await options.browserFiles();
    if (names.some(name => browser.has(name))) return true;
    // Only a module the compiler made for the browser counts as an importer. Vite also serves, and
    // follows the imports of, any other file asked for by address, such as a script that uses the
    // server's code, and a module asked for with a query, whose server parts are still in it.
    return names.some(name => [...server.environments.client.moduleGraph.getModulesByFile(name) ?? []].some(module =>
      [...module.importers].some(importer => importer.file !== null && importer.id === importer.file && browser.has(importer.file))));
  };

  return {
    async withheld(file) {
      const names = namesOf(file);
      return names.some(isServerFile) && !await isBrowserFile(names);
    },
  };
}

/** Answers 404 to a request for a server file on disk. Runs before Vite's own middleware. */
export function hideServerFiles(server: ViteDevServer, files: ServerFiles) {
  return (request: IncomingMessage, response: ServerResponse, next: (error?: unknown) => void): void => {
    const file = requestedFile(server, request.url ?? '/');
    // Whatever else Vite finds for the address is a module, which the `load` hook is asked for.
    if (file === undefined || !isFile(file)) {
      next();
      return;
    }
    files.withheld(file).then((withheld) => {
      if (!withheld) {
        next();
        return;
      }
      response.statusCode = 404;
      response.end();
    }).catch(next);
  };
}

/** The error of a module the dev server keeps to itself: to Vite, as if it had no file. */
export function refuseServerFile(file: string): Error {
  return Object.assign(new Error(`auwla: ${file} is the server's, so the dev server doesn't send it.`), { code: 'ERR_LOAD_URL' });
}

/** The file by the path it was given, and by its real one, when a symlink is on the way. */
function namesOf(file: string): string[] {
  const written = normalizeFile(file);
  try {
    const real = normalizeFile(realpathSync.native(file));
    return real === written ? [written] : [written, real];
  } catch {
    return [written];
  }
}

/** A path to compare: on Windows and macOS, `/SERVER/db.ts` is the same file as `/server/db.ts`. */
function comparable(file: string): string {
  return normalizeFile(file).toLowerCase();
}

function withoutExtension(path: string): string {
  const extension = extname(path);
  return extension === '' ? path : path.slice(0, -extension.length);
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The file on disk an address names: below the root, or anywhere for `/@fs/`. */
function requestedFile(server: ViteDevServer, url: string): string | undefined {
  const { base, root } = server.config;
  let path = url.replace(/[?#].*$/s, '');
  try {
    path = decodeURIComponent(path);
  } catch {
    return undefined; // Vite refuses it as well.
  }
  if (path.includes('\0')) return undefined;
  if (base !== '/' && path.startsWith(base)) path = `/${path.slice(base.length)}`;
  const absolute = /^\/+@fs\/+(.*)$/s.exec(path)?.[1];
  if (absolute === undefined) return resolve(root, `./${path}`);
  return /^[a-z]:/i.test(absolute) ? absolute : `/${absolute}`;
}
