import { existsSync } from 'node:fs';
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { LIVE_BINDING, LIVE_HOST } from '../server/delivery';
import { SETUP_ERRORS } from './setup-errors';
import { writeBuiltServer } from './start';

export const CLOUDFLARE_BUILD_OUTPUT = '.cloudflare/output/v1/config.json';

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

export function usesCloudflareBuildOutput(root: string): boolean {
  return existsSync(resolve(root, 'cloudflare.config.ts'));
}

/** Add Auwla's bindings without changing application data, object classes or trigger configuration. */
export function configureCloudflareProject(config: CloudflareProjectConfig, entry: string | undefined): {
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
  return {
    assetsBinding,
    config: {
      ...config,
      worker: {
        ...worker,
        ...(worker.entrypoint === undefined && entry !== undefined ? { entrypoint: entry } : {}),
        compatibilityFlags: flags.includes('nodejs_compat') ? flags : [...flags, 'nodejs_compat'],
        assets: { ...worker.assets, runWorkerFirst: true, htmlHandling: 'none', notFoundHandling: 'none' },
        env,
        exports: { [LIVE_HOST]: { type: 'durable-object', storage: 'sqlite' }, ...worker.exports },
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
