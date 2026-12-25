import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, relative, resolve } from 'node:path';
import type { SourceLanguage } from '../core/parse/languages';
import { LIVE_BINDING, LIVE_HOST, SOCKET_BINDING, SOCKET_HOST } from '../server/delivery';
import { analyzeServerFunctions } from '../server/functions';
import { isMiddlewareFile } from '../server/registry';
import { isSourcePath } from './collect';
import { SETUP_ERRORS } from './setup-errors';
import { writeBuiltServer } from './start';

export const CLOUDFLARE_BUILD_OUTPUT = '.cloudflare/output/v1/config.json';
export const CLOUDFLARE_SPA_CONFIG = '.auwla/cloudflare-spa.json';

export interface CloudflareStaticOutputOptions {
  readonly root: string;
  readonly clientDirectory: string;
  readonly name?: string;
  readonly compatibilityDate?: string;
}

export interface CloudflareProjectConfig {
  worker: {
    name: string;
    entrypoint?: string;
    compatibilityFlags?: string[];
    assets?: Record<string, unknown>;
    env?: Record<string, { type: string; exportName?: string; worker?: string }>;
    exports?: Record<string, unknown>;
  };
}

export interface CloudflareProjectOptions {
  /** Whether the application defines any `websocket` server functions. */
  readonly webSockets?: boolean;
}

export function usesCloudflareBuildOutput(root: string): boolean {
  return existsSync(resolve(root, 'cloudflare.config.ts'));
}

/**
 * Synchronously check whether the application's server functions define any `websocket` handler,
 * so Cloudflare configuration hooks (which run before the async build starts) can bind and export
 * `AUWLA_WEBSOCKETS` (`AuwlaWebSocketHost`) only when the Worker script exports it.
 */
export function hasCloudflareWebSockets(
  root: string,
  serverFolder = 'server',
  languages?: readonly SourceLanguage[],
): boolean {
  const functionsRoot = resolve(root, serverFolder, 'functions');
  if (!existsSync(functionsRoot)) {
    return false;
  }

  const normalizedFunctions = `${serverFolder.replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+|\/+$/g, '')}/functions`;
  const stack = [functionsRoot];

  while (stack.length > 0) {
    const directory = stack.pop()!;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        stack.push(absolute);
        continue;
      }

      const projectPath = `./${relative(root, absolute).replaceAll('\\', '/')}`;
      if (!isSourcePath(projectPath, languages) || isMiddlewareFile(projectPath)) {
        continue;
      }

      const source = readFileSync(absolute, 'utf8');
      if (!/\bwebsocket\b/.test(source)) {
        continue;
      }

      try {
        const analyzed = analyzeServerFunctions(projectPath, source, normalizedFunctions, languages);
        if (analyzed.functions.some((fn) => fn.method === 'WEBSOCKET')) {
          return true;
        }
      } catch {
        // Ignore transient syntax errors during config startup; the build reports them properly.
      }
    }
  }

  return false;
}

/** Add Auwla's bindings without changing application data, object classes or trigger configuration. */
export function configureCloudflareProject(
  config: CloudflareProjectConfig,
  entry: string | undefined,
  options: CloudflareProjectOptions = {},
): {
  config: CloudflareProjectConfig;
  assetsBinding: string;
} {
  const worker = config.worker;
  const flags = worker.compatibilityFlags ?? [];
  if (flags.includes('no_nodejs_compat')) {
    throw SETUP_ERRORS.cloudflareWithoutNode('cf');
  }
  const env = { ...worker.env };
  const assetsBinding = Object.keys(env).find(name => env[name]?.type === 'assets') ?? 'ASSETS';
  env[assetsBinding] ??= { type: 'assets' };
  env[LIVE_BINDING] ??= { type: 'durable-object', worker: worker.name, exportName: LIVE_HOST };
  if (options.webSockets === true) {
    env[SOCKET_BINDING] ??= { type: 'durable-object', worker: worker.name, exportName: SOCKET_HOST };
  }

  const exports: Record<string, unknown> = {
    [LIVE_HOST]: { type: 'durable-object', storage: 'sqlite' },
    ...(options.webSockets === true ? { [SOCKET_HOST]: { type: 'durable-object', storage: 'sqlite' } } : {}),
    ...worker.exports,
  };

  const compatibilityFlags = [...flags];
  if (!compatibilityFlags.includes('nodejs_compat')) {
    compatibilityFlags.push('nodejs_compat');
  }
  if (
    !compatibilityFlags.includes('enable_request_signal') &&
    !compatibilityFlags.includes('no_enable_request_signal')
  ) {
    compatibilityFlags.push('enable_request_signal');
  }

  return {
    assetsBinding,
    config: {
      ...config,
      worker: {
        ...worker,
        ...(worker.entrypoint === undefined && entry !== undefined ? { entrypoint: entry } : {}),
        compatibilityFlags,
        assets: { ...worker.assets, runWorkerFirst: true, htmlHandling: 'none', notFoundHandling: 'none' },
        env,
        exports,
      },
    },
  };
}

/** Record only the artifact this build produced. The v2 host transfers its own client assets. */
export async function finishCloudflareBuild(options: {
  root: string;
  modern: boolean;
  workerDirectory: string;
  clientDirectory: string;
  workerAssets: Iterable<string>;
}): Promise<void> {
  const { root, modern, workerDirectory, clientDirectory, workerAssets } = options;
  if (!modern) {
    for (const asset of workerAssets) {
      const source = resolve(workerDirectory, asset);
      const target = resolve(clientDirectory, asset);
      // Recent Cloudflare plugins can transfer assets themselves. Older versions leave them in SSR.
      if (existsSync(source)) {
        await mkdir(dirname(target), { recursive: true });
        await copyFile(source, target);
      } else {
        await stat(target);
      }
    }
  }
  const output = modern ? resolve(root, CLOUDFLARE_BUILD_OUTPUT) : resolve(workerDirectory, 'wrangler.json');
  await stat(output);
  await writeBuiltServer(root, 'cloudflare', output);
}

/** Turn a package or directory name into a valid Cloudflare Worker name (`[a-z0-9-]`). */
function sanitizeWorkerName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/^@[^/]+\//, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned === '' ? 'auwla-app' : cleaned;
}

/** Read a default Worker name from `package.json`, falling back to the project folder name. */
function defaultWorkerName(root: string): string {
  const manifest = resolve(root, 'package.json');
  if (existsSync(manifest)) {
    try {
      const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown };
      if (typeof parsed.name === 'string' && parsed.name.trim() !== '') {
        return sanitizeWorkerName(parsed.name);
      }
    } catch {
      // Ignore malformed package.json and fall back to folder name.
    }
  }
  return sanitizeWorkerName(basename(resolve(root)));
}

/**
 * Write a Workers Static Assets Wrangler config for a client-only SPA (`not_found_handling:
 * 'single-page-application'`), so `auwla deploy --target cloudflare` needs no server entry or
 * hand-written `wrangler.json`.
 */
export async function writeCloudflareStaticOutput(options: CloudflareStaticOutputOptions): Promise<string> {
  const { root, clientDirectory, name = defaultWorkerName(root), compatibilityDate = '2025-04-01' } = options;
  const shell = resolve(clientDirectory, 'index.html');
  const shellStat = await stat(shell).catch(() => null);
  if (shellStat === null || !shellStat.isFile()) {
    throw new Error(`auwla: missing built client index.html in ${clientDirectory}`);
  }

  const output = resolve(root, CLOUDFLARE_SPA_CONFIG);
  const directory = relative(dirname(output), resolve(clientDirectory)).replaceAll('\\', '/') || '.';
  const config = {
    name: sanitizeWorkerName(name),
    compatibility_date: compatibilityDate,
    assets: {
      directory,
      not_found_handling: 'single-page-application',
    },
  };

  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(config, null, 2)}\n`);
  return output;
}
