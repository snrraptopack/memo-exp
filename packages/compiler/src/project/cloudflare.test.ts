import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { liveHostConfig } from '../server/delivery';
import { configureCloudflareProject, hasCloudflareWebSockets } from './cloudflare';

describe('Cloudflare Build Output configuration', () => {
  it('adds the live host and connects the Worker to the client assets', () => {
    const { config, assetsBinding } = configureCloudflareProject({ worker: { name: 'notes' } }, 'server.ts');

    expect(assetsBinding).toBe('ASSETS');
    expect(config.worker).toEqual({
      name: 'notes',
      entrypoint: 'server.ts',
      compatibilityFlags: ['nodejs_compat', 'enable_request_signal'],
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
        compatibilityFlags: ['nodejs_compat', 'enable_request_signal'],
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

  it('respects an explicit opt-out from enable_request_signal', () => {
    const { config } = configureCloudflareProject(
      { worker: { name: 'notes', compatibilityFlags: ['nodejs_compat', 'no_enable_request_signal'] } },
      'server.ts',
    );
    expect(config.worker.compatibilityFlags).toEqual(['nodejs_compat', 'no_enable_request_signal']);
  });

  it('auto-wires AUWLA_WEBSOCKETS and AuwlaWebSocketHost when the app has websocket functions', () => {
    const { config } = configureCloudflareProject(
      { worker: { name: 'chat' } },
      'server.ts',
      { webSockets: true },
    );

    expect(config.worker.env).toEqual({
      ASSETS: { type: 'assets' },
      AUWLA_LIVE: { type: 'durable-object', worker: 'chat', exportName: 'AuwlaLiveHost' },
      AUWLA_WEBSOCKETS: { type: 'durable-object', worker: 'chat', exportName: 'AuwlaWebSocketHost' },
    });
    expect(config.worker.exports).toEqual({
      AuwlaLiveHost: { type: 'durable-object', storage: 'sqlite' },
      AuwlaWebSocketHost: { type: 'durable-object', storage: 'sqlite' },
    });

    const wrangler = liveHostConfig({}, { webSockets: true });
    expect(wrangler.durable_objects?.bindings).toEqual([
      { name: 'AUWLA_LIVE', class_name: 'AuwlaLiveHost' },
      { name: 'AUWLA_WEBSOCKETS', class_name: 'AuwlaWebSocketHost' },
    ]);
    expect(wrangler.migrations).toEqual([
      { tag: 'auwla-live-v1', new_sqlite_classes: ['AuwlaLiveHost'] },
      { tag: 'auwla-websocket-v1', new_sqlite_classes: ['AuwlaWebSocketHost'] },
    ]);
  });

  it('detects websocket server functions synchronously from the functions folder', () => {
    const root = mkdtempSync(join(tmpdir(), 'auwla-cf-ws-'));
    try {
      const fnDir = join(root, 'server', 'functions');
      mkdirSync(fnDir, { recursive: true });
      writeFileSync(join(fnDir, 'notes.ts'), `
        export const getNotes = define.function({ async get() { return []; } });
      `);
      expect(hasCloudflareWebSockets(root)).toBe(false);

      writeFileSync(join(fnDir, 'room.ts'), `
        export const joinRoom = define.function({
          live: (_ctx, id: string) => ['room', id],
          websocket(_ctx, _id: string) { return { message(input: string) { return input; } }; },
        });
      `);
      expect(hasCloudflareWebSockets(root)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
