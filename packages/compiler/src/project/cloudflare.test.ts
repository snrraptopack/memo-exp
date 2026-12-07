import { describe, expect, it } from 'bun:test';
import { configureCloudflareProject } from './cloudflare';

describe('Cloudflare Build Output configuration', () => {
  it('adds the live host and connects the Worker to the client assets', () => {
    const { config, assetsBinding } = configureCloudflareProject({ worker: { name: 'notes' } }, 'server.ts');

    expect(assetsBinding).toBe('ASSETS');
    expect(config.worker).toEqual({
      name: 'notes',
      entrypoint: 'server.ts',
      compatibilityFlags: ['nodejs_compat'],
      assets: { runWorkerFirst: true, htmlHandling: 'none', notFoundHandling: 'none' },
      env: {
        ASSETS: { type: 'assets' },
        AUWLA_LIVE: { type: 'durable-object', worker: 'notes', exportName: 'AuwlaLiveHost' },
      },
      exports: { AuwlaLiveHost: { type: 'durable-object', storage: 'sqlite' } },
    });
  });

  it('preserves the bindings and exports of a migrated Worker', () => {
    const original = {
      accountId: 'test-account',
      worker: {
        name: 'chat',
        entrypoint: 'server.ts',
        compatibilityFlags: ['nodejs_compat'],
        assets: { basePath: '/chat' },
        env: {
          SITE: { type: 'assets' },
          CHAT_ROOMS: { type: 'durable-object', worker: 'chat', exportName: 'ChatRoom' },
          AUWLA_LIVE: { type: 'durable-object', worker: 'chat', exportName: 'AuwlaLiveHost' },
        },
        exports: {
          ChatRoom: { type: 'durable-object', storage: 'sqlite' },
          AuwlaLiveHost: { type: 'durable-object', storage: 'legacy-kv' },
        },
      },
    };
    const { config, assetsBinding } = configureCloudflareProject(original, 'other.ts');

    expect(assetsBinding).toBe('SITE');
    expect(config).toMatchObject(original);
    expect(config.worker.env).toEqual(original.worker.env);
    expect(config.worker.exports).toEqual(original.worker.exports);
    expect(config.worker.assets).toMatchObject({ basePath: '/chat', runWorkerFirst: true });
  });

  it('reports Node incompatibility in the new config file', () => {
    expect(() => configureCloudflareProject({ worker: { name: 'notes', compatibilityFlags: ['no_nodejs_compat'] } }, undefined))
      .toThrow('cloudflare.config.ts');
  });
});
