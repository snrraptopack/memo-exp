import { DevEnvironment, resolveConfig, type InlineConfig } from 'vite';
import { SETUP_ERRORS } from '@auwla/compiler';
import type { FullstackPluginApi } from './fullstack';

/** Run the configured graph/declaration hooks without a server, optimizer, or bundle. */
export async function generateProjectTypes(config: InlineConfig): Promise<void> {
  // Vite writes the mode into `NODE_ENV` and leaves it there. A build in the same process would be one for development.
  const before = process.env.NODE_ENV;
  try {
    await writeDeclarations(config);
  } finally {
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  }
}

async function writeDeclarations(config: InlineConfig): Promise<void> {
  const resolved = await resolveConfig({
    ...config,
    plugins: [...(config.plugins ?? []), {
      name: 'auwla:types',
      enforce: 'post',
      config: { order: 'post', handler(userConfig) {
        // Override explicit application optimizer includes as well. This must
        // happen before Vite creates its resolver, not after config resolution.
        userConfig.optimizeDeps = { ...userConfig.optimizeDeps, noDiscovery: true, include: [] };
        userConfig.environments ??= {};
        userConfig.environments.client ??= {};
        const client = userConfig.environments.client;
        client.optimizeDeps = { ...client.optimizeDeps, noDiscovery: true, include: [] };
      } },
    }],
  }, 'serve', 'development');
  const plugin = resolved.plugins.find(candidate => candidate.name === 'auwla');
  if (plugin === undefined) {
    throw SETUP_ERRORS.typesWithoutPlugin();
  }
  const environment = new DevEnvironment('client', resolved, { hot: false });
  try {
    await environment.init();
    await environment.pluginContainer.buildStart();
    // The compiler's plugin builds on demand, so it is asked to build and write them.
    await (plugin.api as FullstackPluginApi | undefined)?.writeDeclarations?.();
  } finally {
    await environment.close();
  }
}
