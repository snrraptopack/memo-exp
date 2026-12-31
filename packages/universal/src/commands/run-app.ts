/**
 * What `auwla desktop`, `auwla phone` and `auwla android` share (`cli.ts`, `android.ts`): building
 * the app the way `auwla build` does, starting its server the way `auwla start` does, and the
 * app's name.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { basename, join, resolve as resolvePath } from 'node:path';
import type { NativeSettings } from '../build/native-config.ts';

/** Where the app is, and how to run Auwla's own command line on it. */
export interface NativeCommandOptions {
  /** The project's folder. */
  readonly root: string;
  /** The browser's entry and the server's, as the app's Vite config names them. */
  readonly clientEntry: string;
  readonly server?: { readonly entry: string; readonly folder?: string };
  /** `@auwla/vite`'s command line (`dist/cli.js`), and the arguments that find the app's config. */
  readonly commandLine: string;
  readonly configArguments: readonly string[];
  /** The app server's port. */
  readonly port?: number;
  /** The app's server where it is deployed (`--server`). Without it, the app uses one started on this PC. */
  readonly serverURL?: string;
}

/**
 * `options` with the server to develop on: the command line's, or else `server.development` in `native.config.ts`. It says
 * when that is the one, as what is done in the app then happens on a real server.
 */
export function onDevelopmentServer<Options extends NativeCommandOptions>(options: Options, settings: NativeSettings): Options {
  if (options.serverURL !== undefined || settings.developmentServer === undefined) {
    return options;
  }
  console.log(`The app's server: ${settings.developmentServer} (\`server.development\` in ${settings.file}). None is started on this PC.`);
  return { ...options, serverURL: settings.developmentServer };
}

/** The port the app's server listens on when the command line names none. */
export const DEFAULT_SERVER_PORT = 3001;

/** `auwla build` on the app: its web build, its server and its Lynx bundle. */
export async function buildApp(options: NativeCommandOptions): Promise<void> {
  const code = await run(process.execPath, [options.commandLine, 'build', ...options.configArguments], options.root);
  if (code !== 0) {
    throw new Error('auwla: the build failed, so there is no app to open.');
  }
}

/** A server started for the app, and how to stop it. */
export interface StartedServer {
  readonly url: string;
  stop(): void;
}

/**
 * Start the app's built server (`auwla start`) and wait until it answers. `host` is the name its
 * URL uses: `localhost` for the desktop, the PC's address for a phone. With `dev` it is the server
 * of `auwla dev` instead, which needs no build and takes each change by itself.
 */
export async function startServer(
  options: NativeCommandOptions,
  host: string,
  command: 'start' | 'dev' = 'start',
): Promise<StartedServer> {
  const port = options.port ?? DEFAULT_SERVER_PORT;
  // Whoever listens there would answer below in place of this app's server, and the app would open on another app's. `auwla dev` may
  // also take the next port, where the phone does not look.
  if (await isInUse(port)) {
    throw new Error(`auwla: port ${port} is in use, by another app's server or by this one's in another terminal. Stop that one, or give another port: \`--port <number>\`.`);
  }
  const child = spawn(process.execPath, [options.commandLine, command, ...options.configArguments, '--port', String(port)], {
    cwd: options.root,
    stdio: 'inherit',
    windowsHide: true,
  });

  let exited = false;
  child.once('exit', () => {
    exited = true;
  });

  // Wait for the server's first answer, of any kind.
  const local = `http://localhost:${port}`;
  const started = Date.now();
  while (true) {
    if (exited) {
      throw new Error('auwla: the app\'s server stopped as it started; it says why above.');
    }
    try {
      await fetch(`${local}/`);
      break;
    } catch {
      // Not listening yet.
    }
    if (Date.now() - started > 30_000) {
      stopChild(child);
      throw new Error(`auwla: the app's server did not answer on port ${port} within 30 seconds.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  return {
    url: `http://${host}:${port}`,
    stop: () => stopChild(child),
  };
}

/** Leave the server running until Ctrl+C. */
export async function untilStopped(server: StartedServer): Promise<number> {
  try {
    return await new Promise<number>((resolve) => {
      process.once('SIGINT', () => resolve(0));
      process.once('SIGTERM', () => resolve(0));
    });
  } finally {
    server.stop();
  }
}

/** Whether a program on this PC listens on `port`. */
function isInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: 'localhost' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

/**
 * Stop a child process. On Windows a child keeps running after its parent ends unless it is
 * stopped, so every way out of a command stops its server.
 */
function stopChild(child: ChildProcess): void {
  if (child.exitCode === null) {
    child.kill();
  }
}

/**
 * The app's name, for its window, its saved values' file (`<name>.storage.json`) and its Android app: its
 * package's name without a scope, or the project folder's name when it has no package. Two apps
 * with different names never share a file.
 */
export function appName(root: string): string {
  const packageFile = join(root, 'package.json');
  let name: string | undefined;
  if (existsSync(packageFile)) {
    try {
      name = (JSON.parse(readFileSync(packageFile, 'utf8')) as { name?: string }).name;
    } catch {
      // A package file that doesn't parse names nothing; the folder's name is used below.
    }
  }

  // Only letters, digits, `.`, `_` and `-` go in a file name, the rest become `-`.
  const plain = (name ?? basename(resolvePath(root))).replace(/^@[^/]+\//, '').replace(/[^\w.-]+/g, '-');
  return plain === '' || plain === '-' ? 'app' : plain;
}

/**
 * Run a command, showing its output, and give its exit code. `windowsVerbatimArguments` passes
 * the arguments on Windows exactly as they are, for a caller that has quoted them itself; `env` is
 * the command's environment when it is not this process's own.
 */
export function run(
  command: string,
  args: readonly string[],
  cwd: string,
  options: { readonly windowsVerbatimArguments?: boolean; readonly env?: NodeJS.ProcessEnv } = {},
): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: 'inherit', windowsHide: true, ...options });
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  });
}
