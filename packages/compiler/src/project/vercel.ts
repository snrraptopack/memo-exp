import { cp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { VERCEL_MAX_DURATION, type VercelRuntime } from '../server/delivery';
import { writeBuiltServer } from './start';

export interface VercelOutputOptions {
  readonly root: string;
  readonly runtime: VercelRuntime;
  readonly clientDirectory: string;
  /** A dedicated directory with a self-contained server bundle and any files it imports. */
  readonly serverDirectory: string;
  readonly base?: string;
}

export interface VercelStaticOutputOptions {
  readonly root: string;
  readonly clientDirectory: string;
  readonly base?: string;
}

export const VERCEL_HANDLER = 'index.mjs';

/** Normalize a Vite `base` path into a URL mount pathname under `.vercel/output/static`. */
function vercelMountPath(base: string): string {
  return base.startsWith('/') && !base.startsWith('//')
    ? new URL(base, 'http://localhost').pathname
    : '/';
}

/** Package a client-only SPA build using Vercel's Build Output API (v3), with SPA fallback routing. */
export async function writeVercelStaticOutput(options: VercelStaticOutputOptions): Promise<string> {
  const { root, clientDirectory, base = '/' } = options;
  const shell = resolve(clientDirectory, 'index.html');
  const shellStat = await stat(shell).catch(() => null);
  if (shellStat === null || !shellStat.isFile()) {
    throw new Error(`auwla: missing built client index.html in ${clientDirectory}`);
  }

  const output = resolve(root, '.vercel', 'output');
  const mountPath = vercelMountPath(base);
  const staticDirectory = join(output, 'static', mountPath);
  const fallback = `${mountPath === '/' ? '' : mountPath.replace(/\/$/, '')}/index.html`;

  await rm(output, { recursive: true, force: true });
  await mkdir(staticDirectory, { recursive: true });
  await cp(clientDirectory, staticDirectory, { recursive: true });

  await writeJson(join(output, 'config.json'), {
    version: 3,
    routes: [
      { handle: 'filesystem' },
      { src: '/.*', dest: fallback },
    ],
  });

  return output;
}

/** Package the two builds using Vercel's Build Output API. */
export async function writeVercelOutput(options: VercelOutputOptions): Promise<string> {
  const { root, runtime, clientDirectory, serverDirectory, base = '/' } = options;
  const output = resolve(root, '.vercel', 'output');
  const functionDirectory = join(output, 'functions', 'ssr.func');
  const handler = await stat(join(serverDirectory, VERCEL_HANDLER));
  if (!handler.isFile()) {
    throw new Error('auwla: missing Vercel server bundle');
  }

  await rm(output, { recursive: true, force: true });
  await mkdir(functionDirectory, { recursive: true });
  await cp(serverDirectory, functionDirectory, { recursive: true });

  const mountPath = vercelMountPath(base);
  const staticDirectory = join(output, 'static', mountPath);
  const shell = resolve(clientDirectory, 'index.html');
  // The shell is embedded in the function. A static index would intercept the root page.
  await cp(clientDirectory, staticDirectory, {
    recursive: true,
    filter: (path) => resolve(path) !== shell,
  });

  await writeJson(join(functionDirectory, '.vc-config.json'), {
    // Node 26 needs Vercel CLI 65.8.0 or later to deploy a prebuilt output. Vercel has no Bun 1.5 yet.
    runtime: runtime === 'vercel-bun' ? 'bun1.4.x' : 'nodejs26.x',
    launcherType: 'Nodejs',
    handler: VERCEL_HANDLER,
    maxDuration: VERCEL_MAX_DURATION,
    supportsResponseStreaming: true,
  });
  await writeJson(join(output, 'config.json'), {
    version: 3,
    routes: [
      { handle: 'filesystem' },
      { src: '/.*', dest: '/ssr' },
    ],
  });
  // The handler in the server build can serve the client directory. The deployed copy relies on Vercel's static assets.
  await writeBuiltServer(root, runtime, join(serverDirectory, VERCEL_HANDLER));

  return output;
}

function writeJson(path: string, data: object): Promise<void> {
  return writeFile(path, JSON.stringify(data, null, 2) + '\n');
}
