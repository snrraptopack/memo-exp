import { cloudflare as workerRuntime, type PluginConfig } from '@cloudflare/vite-plugin';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import type { FullstackPluginApi } from './fullstack';

/** Configure the official Worker host while Auwla owns frontend delivery. */
export function cloudflare(options: PluginConfig = {}): Plugin[] {
  let binding = 'ASSETS';
  let root = process.cwd();
  let entry: string | undefined;
  const integration: Plugin = {
    name: 'auwla:cloudflare', enforce: 'pre',
    config(config) {
      root = resolve(config.root ?? root);
      const plugin = ((config.plugins as unknown[] | undefined)?.flat(Infinity) as Plugin[] | undefined)?.find(plugin => plugin?.name === 'auwla');
      const api = plugin?.api as FullstackPluginApi | undefined;
      entry = api?.serverEntry;
      if (entry) entry = resolve(root, entry);
      return {
        server: { host: config.server?.host ?? '127.0.0.1', port: config.server?.port ?? 3000 },
      };
    },
    configResolved(config) {
      const plugin = config.plugins.find(plugin => plugin.name === 'auwla');
      const api = plugin?.api as FullstackPluginApi | undefined;
      if (!api?.serverEntry || api.runtime !== 'cloudflare') {
        throw new Error("auwla: cloudflare() requires auwla({ clientEntry, serverEntry, runtime: 'cloudflare' })");
      }
      api.nativeDevelopment = true;
      api.cloudflareAssetsBinding = binding;
    },
    buildApp: {
      order: 'post',
      async handler(builder) {
        const worker = builder.environments.ssr;
        const client = builder.environments.client;
        if (!worker?.isBuilt || !client?.isBuilt) return;
        const workerDirectory = resolve(root, worker.config.build.outDir);
        const clientDirectory = resolve(root, client.config.build.outDir);
        const manifest = JSON.parse(await readFile(join(workerDirectory, '.vite/manifest.json'), 'utf8')) as Record<string, { assets?: string[] }>;
        for (const asset of new Set(Object.values(manifest).flatMap(chunk => chunk.assets ?? []))) {
          const target = join(clientDirectory, asset);
          await mkdir(dirname(target), { recursive: true });
          await copyFile(join(workerDirectory, asset), target);
        }
      },
    },
  };
  return [integration, ...workerRuntime({
    ...options,
    viteEnvironment: { ...options.viteEnvironment, name: 'ssr' },
    config(config) {
      // The plugin merges what this returns into the Wrangler file's config with `defu`, which
      // joins arrays, so it returns only what changes: the author's own `config` and Auwla's
      // settings. Returning the whole config listed every binding and flag twice in the built
      // wrangler.json, and Wrangler refuses a binding named twice.
      const customized = (typeof options.config === 'function' ? options.config(config) : options.config) ?? {};
      const flags = [...(customized.compatibility_flags ?? []), ...(config.compatibility_flags ?? [])];
      binding = customized.assets?.binding ?? config.assets?.binding ?? 'ASSETS';
      if (flags.includes('no_nodejs_compat')) {
        throw new Error('auwla: Worker request context requires Node compatibility for AsyncLocalStorage');
      }
      return {
        ...customized,
        ...((customized.main ?? config.main) === undefined ? { main: entry } : {}),
        ...(flags.includes('nodejs_compat') ? {} : { compatibility_flags: [...(customized.compatibility_flags ?? []), 'nodejs_compat'] }),
        assets: { ...customized.assets, binding, run_worker_first: true, html_handling: 'none', not_found_handling: 'none' },
      };
    },
  })];
}

export default cloudflare;
