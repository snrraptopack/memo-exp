/**
 * What the dev server doesn't send when it is asked for by address.
 *
 * Vite serves any file of the project folder, and that folder also holds the server's code and,
 * with SQLite, the app's data. No page asks for them, but whoever can reach the dev server could:
 * with `--host`, that is everyone on the network. A build has none of this, as only `dist/client`
 * is served.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, resolve } from 'node:path';
import type { ViteDevServer } from 'vite';
import { normalizeFile } from './paths';

/** SQLite files, and the ones it keeps beside them while the database is open. */
const DATABASE = /\.(?:db|db3|sqlite|sqlite3)(?:-(?:wal|shm|journal))?$/i;
const STYLESHEET = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss)$/i;

export interface ServerFiles {
  /** The server folder and the server entry, as absolute paths. */
  readonly folder?: string;
  readonly entry?: string;
}

/** Answers 404 to a request for a server file. Runs before Vite's own middleware. */
export function hideServerFiles(server: ViteDevServer, files: ServerFiles) {
  const folder = files.folder === undefined ? undefined : `${comparable(files.folder)}/`;
  const entry = files.entry === undefined ? undefined : withoutExtension(comparable(files.entry));

  const hidden = (file: string): boolean => {
    const path = comparable(file);
    if (DATABASE.test(path)) return true;
    // Vite completes a path without its extension: `/server` is `server.ts`.
    if (entry !== undefined && withoutExtension(path) === entry) return true;
    if (folder === undefined || !path.startsWith(folder)) return false;
    // A page the server renders may use a stylesheet or an image from here.
    return !STYLESHEET.test(path) && !server.config.assetsInclude(path);
  };

  return (request: IncomingMessage, response: ServerResponse, next: () => void): void => {
    const file = requestedFile(server, request.url ?? '/');
    if (file === undefined || !hidden(file) || importedByBrowser(server, file)) {
      next();
      return;
    }
    response.statusCode = 404;
    response.end();
  };
}

/** A path to compare: on Windows and macOS, `/SERVER/db.ts` is the same file as `/server/db.ts`. */
function comparable(file: string): string {
  return normalizeFile(file).toLowerCase();
}

function withoutExtension(path: string): string {
  const extension = extname(path);
  return extension === '' ? path : path.slice(0, -extension.length);
}

/** The file Vite would read for a URL: below the root, or anywhere for `/@fs/` and `/@id/`. */
function requestedFile(server: ViteDevServer, url: string): string | undefined {
  const { base, root } = server.config;
  let path = url.replace(/[?#].*$/s, '');
  try {
    path = decodeURIComponent(path);
  } catch {
    return undefined; // Vite refuses it as well.
  }
  if (base !== '/' && path.startsWith(base)) path = `/${path.slice(base.length)}`;
  const id = /^\/+@(?:fs|id)\/+(.*)$/s.exec(path);
  if (id === null) return resolve(root, `./${path}`);
  const name = id[1]!;
  const absolute = /^[a-z]:/i.test(name) ? name : `/${name}`;
  // `/@id/` also takes a path from the root, as an import writes it.
  return normalizeFile(absolute).startsWith(`${normalizeFile(root)}/`) ? absolute : resolve(root, `./${name}`);
}

/**
 * Whether browser code imports the file, so the browser may have it. The components of an
 * interactive server page can be in the server folder (`wiki/compiler/server.md`). Browser code
 * that imports the server's own is refused by the compiler before this.
 */
function importedByBrowser(server: ViteDevServer, file: string): boolean {
  const modules = server.environments.client.moduleGraph.getModulesByFile(normalizeFile(file));
  return modules !== undefined && [...modules].some(module => module.importers.size > 0);
}
