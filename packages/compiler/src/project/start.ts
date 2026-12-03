import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
import { nativeServerRuntime, type ServerRuntime } from '../server/delivery';
import { SETUP_ERRORS } from './setup-errors';

export const BUILT_SERVER_FILE = '.auwla/start.json';

export interface BuiltServer {
  readonly runtime: ServerRuntime;
  readonly entry: string;
}

const runtimes: readonly ServerRuntime[] = ['bun', 'node', 'cloudflare', 'vercel-bun', 'vercel-node'];

/** The output directories can be rewritten during a build, so the old record is no longer safe. */
export function clearBuiltServer(root: string): Promise<void> {
  return rm(resolve(root, BUILT_SERVER_FILE), { force: true });
}

/** Record the entry only after a successful server build. Paths are relative to the project. */
export async function writeBuiltServer(root: string, runtime: ServerRuntime, entry: string): Promise<void> {
  const file = resolve(root, BUILT_SERVER_FILE);
  const temporary = `${file}.${randomUUID()}`;
  const manifest = { runtime, entry: relative(root, entry).replaceAll('\\', '/') };
  await mkdir(dirname(file), { recursive: true });
  await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`);
  await rename(temporary, file);
}

/** Find the built artifact without probing for entries left by another target. */
export async function readBuiltServer(root: string, expected?: ServerRuntime): Promise<BuiltServer> {
  const file = resolve(root, BUILT_SERVER_FILE);
  const manifest: Partial<BuiltServer> | null = await readFile(file, 'utf8')
    .then((contents) => JSON.parse(contents), () => null)
    .catch(() => null);
  if (!manifest?.runtime || !runtimes.includes(manifest.runtime) || typeof manifest.entry !== 'string' || manifest.entry === '') {
    throw SETUP_ERRORS.buildRequired(expected);
  }
  if (expected !== undefined && manifest.runtime !== expected) {
    throw SETUP_ERRORS.buildRequired(expected, manifest.runtime);
  }
  const entry = resolve(root, manifest.entry);
  if (!existsSync(entry)) {
    throw SETUP_ERRORS.buildRequired(manifest.runtime);
  }
  return { runtime: manifest.runtime, entry };
}

/** Run the compiler's recorded build. Tool adapters may use their own Worker preview host. */
export async function startBuiltServer(root: string, build: BuiltServer, port?: number): Promise<number> {
  const runtime = nativeServerRuntime(build.runtime);
  const node = process.versions.bun ? 'node' : process.execPath;
  if (runtime === 'cloudflare') {
    const require = createRequire(resolve(root, 'package.json'));
    const executable = await Promise.resolve().then(() => require.resolve('wrangler/bin/wrangler.js')).catch(error => {
      throw Object.assign(SETUP_ERRORS.wranglerRequired(), { cause: error });
    });
    return runServer(node, [executable, 'dev', '--local', '--config', build.entry, '--ip', '127.0.0.1',
      '--port', String(port ?? process.env.PORT ?? 3000)], root, false);
  }
  const args = [build.entry, '--auwla-start'];
  if (port !== undefined) {
    args.push(`--auwla-port=${port}`);
  }
  return runStartChild(runtime === 'bun' ? 'bun' : node, args, root);
}

/** Hand off a start command or its built server, keeping the parent's lifetime tied to the child. */
export function runStartChild(executable: string, args: string[], root: string): Promise<number> {
  return runServer(executable, args, root, true);
}

function runServer(executable: string, args: string[], root: string, managed: boolean): Promise<number> {
  return new Promise((done, reject) => {
    const child = spawn(executable, args, {
      cwd: root, stdio: managed ? ['inherit', 'inherit', 'inherit', 'ipc'] : 'inherit', windowsHide: true,
    });
    const closeChild = () => {
      // Closing IPC asks an Auwla host to drain on Windows too, where sending a signal kills it.
      if (child.connected) {
        child.disconnect();
      }
    };
    const interrupt = () => {
      if (managed) {
        closeChild();
      } else if (process.platform !== 'win32' && !process.stdin.isTTY) {
        child.kill('SIGINT');
      }
    };
    const terminate = () => {
      if (managed) {
        closeChild();
      } else {
        child.kill('SIGTERM');
      }
    };
    const release = () => {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', terminate);
      if (managed) {
        process.off('disconnect', closeChild);
      }
    };
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', terminate);
    if (managed && process.send !== undefined) {
      process.on('disconnect', closeChild);
      if (!process.connected) {
        closeChild();
      }
    }
    child.once('error', (error) => {
      release();
      reject(Object.assign(SETUP_ERRORS.runtimeMissing(executable), { cause: error }));
    });
    child.once('exit', (code, signal) => {
      release();
      done(code ?? (signal === 'SIGINT' ? 130 : 143));
    });
  });
}
