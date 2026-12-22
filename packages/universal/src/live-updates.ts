/**
 * What `auwla android --watch` is made of besides building the app (`android.ts`): hearing of each
 * file that is saved, and giving the phone the new bundle over the cable. The phone's side is
 * `LiveUpdates.java`, in builds for trying the app.
 */
import { createHash } from 'node:crypto';
import { readdirSync, statSync, watch, type FSWatcher } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, join } from 'node:path';

// ---- The files that are saved ----------------------------------------------------------

/** The files an app is made of. A database or a log that its server writes is none. */
const SOURCE_FILE = /\.(?:auwla|[cm]?[jt]sx?|json|css|svg|png|jpe?g|gif|webp|ttf|otf|woff2?)$/i;

/** Folders of the project that hold no source: what is built, and what is installed. */
const OTHER_FOLDERS = new Set(['node_modules', 'dist']);

/** An editor saves several files at once, or one in several steps, so a change waits for the next. */
const SETTLES_AFTER = 100;

/** The changes to a project's files, as they happen. */
export interface ProjectChanges {
  /** The files saved since the last call, as paths in the project. Waits until there is one. */
  next(): Promise<string[]>;
  close(): void;
}

/** Whether a folder of this name may hold source. */
function holdsSource(name: string): boolean {
  return !name.startsWith('.') && !OTHER_FOLDERS.has(name);
}

/** Whether `path`, in the project, is one of the files the app is made of. */
export function isSourceFile(path: string): boolean {
  const parts = path.replaceAll('\\', '/').split('/');
  return SOURCE_FILE.test(path) && parts.every(holdsSource);
}

/** Whether the system itself follows a folder with all in it. On Linux, Node loses files it follows so. */
const FOLLOWS_WHOLE_FOLDERS = process.platform === 'win32' || process.platform === 'darwin';

/**
 * Follow the project at `root`. Its folders are followed by themselves, and not the project as a
 * whole: a build writes thousands of files to `.auwla` and `dist`, among which Windows would lose the
 * one that matters.
 */
export function watchProject(root: string): ProjectChanges {
  const changed = new Set<string>();
  /** The folders followed, by their paths in the project. The project's own is `''`. */
  const folders = new Map<string, FSWatcher>();
  let settling: ReturnType<typeof setTimeout> | undefined;
  let waiting: ((files: string[]) => void) | undefined;

  /** Give what changed to who waits for it, once the changes have settled. */
  function deliver(): void {
    settling = undefined;
    if (waiting !== undefined && changed.size > 0) {
      const files = [...changed].sort();
      changed.clear();
      waiting(files);
      waiting = undefined;
    }
  }

  function noteChange(path: string): void {
    if (isSourceFile(path)) {
      changed.add(path.replaceAll('\\', '/'));
      clearTimeout(settling);
      settling = setTimeout(deliver, SETTLES_AFTER);
    }
  }

  /** The folders and the files in `folder`, without those that hold no source. */
  function contentsOf(folder: string): { readonly folders: string[]; readonly files: string[] } {
    const entries = readdirSync(join(root, folder), { withFileTypes: true });
    return {
      folders: entries.filter((entry) => entry.isDirectory() && holdsSource(entry.name)).map(({ name }) => join(folder, name)),
      files: entries.filter((entry) => entry.isFile()).map(({ name }) => join(folder, name)),
    };
  }

  /** Follow `folder` and the folders in it. With `isNew` it came with files nobody has heard of. */
  function follow(folder: string, isNew: boolean): void {
    const whole = FOLLOWS_WHOLE_FOLDERS && folder !== '';
    const watcher = watch(join(root, folder), { recursive: whole }, (_event, name) => {
      if (name !== null) {
        onChange(join(folder, name), !whole);
      }
    });
    // Windows reports a followed folder that is deleted as an error.
    watcher.on('error', () => unfollow(folder));
    folders.set(folder, watcher);

    const contents = contentsOf(folder);
    if (isNew) {
      contents.files.forEach(noteChange);
    }
    if (!whole) {
      contents.folders.forEach((inner) => follow(inner, isNew));
    } else if (isNew) {
      contents.folders.forEach(noteFilesIn);
    }
  }

  function noteFilesIn(folder: string): void {
    const contents = contentsOf(folder);
    contents.files.forEach(noteChange);
    contents.folders.forEach(noteFilesIn);
  }

  /** Stop following `folder` and those in it. */
  function unfollow(folder: string): void {
    for (const [path, watcher] of [...folders]) {
      if (path === folder || path.startsWith(join(folder, '/'))) {
        watcher.close();
        folders.delete(path);
      }
    }
  }

  /** Something at `path` was written, came or went. `followsFolders`: a new folder is not followed yet. */
  function onChange(path: string, followsFolders: boolean): void {
    if (followsFolders && holdsSource(basename(path))) {
      try {
        const isFolder = statSync(join(root, path), { throwIfNoEntry: false })?.isDirectory() === true;
        if (!isFolder) {
          unfollow(path);
        } else if (!folders.has(path)) {
          follow(path, true);
        }
      } catch {
        // Gone again as it was looked at, which is a change of its own.
      }
    }
    noteChange(path);
  }

  follow('', false);
  return {
    next() {
      return new Promise((resolve) => {
        waiting = resolve;
        if (settling === undefined) {
          deliver();
        }
      });
    },
    close() {
      clearTimeout(settling);
      folders.forEach((watcher) => watcher.close());
      folders.clear();
    },
  };
}

// ---- The bundle, for the phone ---------------------------------------------------------

/**
 * How long the phone's question for the next bundle is held before it is told there is none, and asks
 * again. Shorter than `LiveUpdates.java` waits for an answer.
 */
const HOLD_FOR = 20_000;

/** Gives the app on the phone its bundle, and each new one. */
export interface LiveUpdates {
  /** The port on this PC, of this PC's own choosing. */
  readonly port: number;
  /**
   * Show `bundle` in the app with this id. False when it is the one the app was given before, as after a
   * change that is only for the server.
   */
  publish(app: string, bundle: Buffer): boolean;
  close(): void;
}

/**
 * Serve the bundle to the phone, on this PC only: the phone reaches it through the cable.
 *
 *     GET /bundle?app=<id>                  the bundle, named by its `X-Auwla-Version`
 *     GET /next?app=<id>&shown=<version>    200 once there is another one, 204 to ask again
 *
 * An app that is not the one being worked on gets 404.
 */
export async function serveUpdates(holdFor = HOLD_FOR): Promise<LiveUpdates> {
  let current: { readonly app: string; readonly version: string; readonly bundle: Buffer } | undefined;
  /** The phones that wait for the next bundle: how to look again whether they are to be answered. */
  const waiting = new Set<() => void>();

  /** Answer once there is another bundle than `shown`, or after a while that there is none. */
  function answerNext(response: ServerResponse, app: string | null, shown: string | null): void {
    const finish = (status: number) => {
      clearTimeout(giveUp);
      waiting.delete(look);
      response.writeHead(status).end();
    };
    const look = () => {
      if (current?.app !== app) {
        finish(404);
      } else if (current?.version !== shown) {
        finish(200);
      }
    };
    const giveUp = setTimeout(() => finish(204), holdFor);
    waiting.add(look);
    response.once('close', () => {
      clearTimeout(giveUp);
      waiting.delete(look);
    });
    look();
  }

  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
    const app = searchParams.get('app');
    if (current === undefined || current.app !== app) {
      response.writeHead(404).end();
    } else if (pathname === '/next') {
      answerNext(response, app, searchParams.get('shown'));
    } else if (pathname === '/bundle') {
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': current.bundle.length,
        'x-auwla-version': current.version,
      }).end(current.bundle);
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  return {
    port: (server.address() as AddressInfo).port,
    publish(app, bundle) {
      const version = createHash('sha256').update(bundle).digest('hex').slice(0, 16);
      if (current?.app === app && current.version === version) {
        return false;
      }
      current = { app, version, bundle };
      for (const look of [...waiting]) {
        look();
      }
      return true;
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
