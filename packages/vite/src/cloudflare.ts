import { cloudflare as workerRuntime, type PluginConfig } from '@cloudflare/vite-plugin';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import {
  configureCloudflareProject, finishCloudflareBuild, hasCloudflareWebSockets, liveHostConfig, SETUP_ERRORS,
  usesCloudflareBuildOutput, type CloudflareProjectConfig, type SourceLanguage,
} from '@auwla/compiler';
import type { FullstackPluginApi } from './fullstack';

/** Configure the official Worker host while Auwla owns frontend delivery. */
export function cloudflare(options: PluginConfig = {}): Plugin[] {
  let binding = 'ASSETS';
  let root = process.cwd();
  let entry: string | undefined;
  let serverFolder: string | undefined;
  let languages: readonly SourceLanguage[] | undefined;
  let modern = false;
  const workerAssets = new Set<string>();
  const integration: Plugin = {
    name: 'auwla:cloudflare', enforce: 'pre',
    config(config, env) {
      root = resolve(config.root ?? root);
      modern = usesCloudflareBuildOutput(root);
      const plugin = ((config.plugins as unknown[] | undefined)?.flat(Infinity) as Plugin[] | undefined)?.find(plugin => plugin?.name === 'auwla');
      const api = plugin?.api as FullstackPluginApi | undefined;
      entry = api?.serverEntry;
      serverFolder = api?.serverFolder;
      languages = api?.languages;
      if (entry) entry = resolve(root, entry);
      // Vite defaults SSR builds to unminified output, which inflates Cloudflare Worker bundles
      // against script size limits. Minify Worker production builds unless explicitly disabled.
      const minifyWorker = config.environments?.ssr?.build?.minify
        ?? (config.build?.minify === false ? false : env.command === 'build');
      return {
        server: { host: config.server?.host ?? '127.0.0.1', port: config.server?.port ?? 3000 },
        environments: {
          ssr: {
            build: {
              minify: minifyWorker,
            },
          },
        },
      };
    },
    configResolved(config) {
      const plugin = config.plugins.find(plugin => plugin.name === 'auwla');
      const api = plugin?.api as FullstackPluginApi | undefined;
      if (!api?.serverEntry || api.runtime !== 'cloudflare') {
        throw SETUP_ERRORS.cloudflareWithoutServer();
      }
      api.nativeDevelopment = true;
      api.cloudflareAssetsBinding = binding;
    },
  };
  const output: Plugin = {
    name: 'auwla:cloudflare-output', enforce: 'post',
    writeBundle(_options, bundle) {
      if (modern || this.environment.name !== 'ssr') {
        return;
      }
      workerAssets.clear();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === 'chunk') {
          for (const asset of chunk.viteMetadata?.importedAssets ?? []) {
            workerAssets.add(asset);
          }
        }
      }
    },
    buildApp: {
      order: 'post',
      async handler(builder) {
        const worker = builder.environments.ssr;
        const client = builder.environments.client;
        if (!worker?.isBuilt || !client?.isBuilt) {
          return;
        }
        const workerDirectory = resolve(root, worker.config.build.outDir);
        const clientDirectory = resolve(root, client.config.build.outDir);
        await finishCloudflareBuild({ root, modern, workerDirectory, clientDirectory, workerAssets });
      },
    },
  };
  return [integration, ...workerRuntime({
    ...options,
    viteEnvironment: { ...options.viteEnvironment, name: 'ssr' },
    config(config) {
      const webSockets = hasCloudflareWebSockets(root, serverFolder, languages);
      if (modern) {
        if (!('worker' in config)) {
          throw SETUP_ERRORS.cloudflarePluginVersion(true);
        }
        // v1 and v2 share the npm package name. This build is typed with the legacy peer, while
        // the app supplies the v2 peer and its parsed Cloudflare project config when it uses cf.
        const customize = options.config as ((input: CloudflareProjectConfig) => CloudflareProjectConfig) | undefined;
        const input = config as unknown as CloudflareProjectConfig;
        const configured = configureCloudflareProject(
          typeof customize === 'function' ? customize(input) : input,
          entry,
          { webSockets },
        );
        binding = configured.assetsBinding;
        return configured.config as unknown as typeof config;
      }
      if ('worker' in config) {
        throw SETUP_ERRORS.cloudflarePluginVersion(false);
      }
      // The plugin merges what this returns into the Wrangler file's config with `defu`, which
      // joins arrays, so it returns only what changes: the author's own `config` and Auwla's
      // settings. Returning the whole config listed every binding and flag twice in the built
      // wrangler.json, and Wrangler refuses a binding named twice.
      const customized = (typeof options.config === 'function' ? options.config(config) : options.config) ?? {};
      const flags = [...(customized.compatibility_flags ?? []), ...(config.compatibility_flags ?? [])];
      binding = customized.assets?.binding ?? config.assets?.binding ?? 'ASSETS';
      if (flags.includes('no_nodejs_compat')) {
        throw SETUP_ERRORS.cloudflareWithoutNode();
      }
      // The live host (and WebSocket host when defined), which keep live readers and rooms in one
      // place across isolates, unless the app's config already declares them (`liveHostConfig`).
      const live = liveHostConfig({
        durable_objects: { bindings: [...config.durable_objects?.bindings ?? [], ...customized.durable_objects?.bindings ?? []] },
        migrations: [...config.migrations ?? [], ...customized.migrations ?? []],
      }, { webSockets });
      return {
        ...customized,
        ...(live.durable_objects === undefined ? {} : {
          durable_objects: { ...customized.durable_objects, bindings: [...customized.durable_objects?.bindings ?? [], ...live.durable_objects.bindings] },
        }),
        ...(live.migrations === undefined ? {} : { migrations: [...customized.migrations ?? [], ...live.migrations] }),
        ...((customized.main ?? config.main) === undefined ? { main: entry } : {}),
        ...(flags.includes('nodejs_compat') ? {} : { compatibility_flags: [...(customized.compatibility_flags ?? []), 'nodejs_compat'] }),
        assets: { ...customized.assets, binding, run_worker_first: true, html_handling: 'none', not_found_handling: 'none' },
      };
    },
  }), output];
}

export default cloudflare;
