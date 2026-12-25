/** One-step SPA & fullstack deployment planning and output (`project/deploy.ts`). */
import { describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLOUDFLARE_BUILD_OUTPUT, CLOUDFLARE_SPA_CONFIG, writeCloudflareStaticOutput } from './cloudflare';
import { detectDeployTarget, planDeployCommand, prepareSpaDeployOutput, requireDeployTarget } from './deploy';
import { writeBuiltServer } from './start';
import { writeVercelStaticOutput } from './vercel';

function makeTempProject(): string {
  return mkdtempSync(join(tmpdir(), 'auwla-deploy-'));
}

describe('deploy target detection', () => {
  it('detects target from runtime, config files, or explicit flag', () => {
    const root = makeTempProject();
    try {
      expect(detectDeployTarget(root)).toBeUndefined();
      expect(() => requireDeployTarget(root)).toThrow('AW-P011');
      expect(requireDeployTarget(root, 'cloudflare')).toBe('cloudflare');
      expect(requireDeployTarget(root, 'vercel')).toBe('vercel');
      expect(detectDeployTarget(root, 'cloudflare')).toBe('cloudflare');
      expect(detectDeployTarget(root, 'vercel-bun')).toBe('vercel');
      expect(detectDeployTarget(root, 'vercel-node')).toBe('vercel');

      writeFileSync(join(root, 'vercel.json'), '{}');
      expect(detectDeployTarget(root)).toBe('vercel');
      rmSync(join(root, 'vercel.json'));

      writeFileSync(join(root, 'wrangler.jsonc'), '{}');
      expect(detectDeployTarget(root)).toBe('cloudflare');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('SPA static deploy output', () => {
  it('packages Vercel SPA output with index.html and SPA fallback routing', async () => {
    const root = makeTempProject();
    const dist = join(root, 'dist');
    try {
      mkdirSync(join(dist, 'assets'), { recursive: true });
      writeFileSync(join(dist, 'index.html'), '<!doctype html><div id="app"></div>');
      writeFileSync(join(dist, 'assets', 'app.js'), 'console.log(1);');

      const out = await writeVercelStaticOutput({ root, clientDirectory: dist });
      expect(existsSync(join(out, 'static', 'index.html'))).toBe(true);
      expect(existsSync(join(out, 'static', 'assets', 'app.js'))).toBe(true);

      const config = JSON.parse(readFileSync(join(out, 'config.json'), 'utf8'));
      expect(config).toEqual({
        version: 3,
        routes: [
          { handle: 'filesystem' },
          { src: '/.*', dest: '/index.html' },
        ],
      });

      const previewCmd = await planDeployCommand({ root, target: 'vercel', fullstack: false, clientDirectory: dist });
      expect(previewCmd.cli).toBe('vercel');
      expect(previewCmd.args).toEqual(['deploy', '--prebuilt']);

      const prodCmd = await planDeployCommand({ root, target: 'vercel', fullstack: false, clientDirectory: dist, production: true });
      expect(prodCmd.args).toEqual(['deploy', '--prebuilt', '--prod']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('packages Cloudflare Workers Static Assets SPA config with zero manual config', async () => {
    const root = makeTempProject();
    const dist = join(root, 'dist');
    try {
      mkdirSync(dist, { recursive: true });
      writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@me/My Portfolio!' }));
      writeFileSync(join(dist, 'index.html'), '<!doctype html><div id="app"></div>');

      const configFile = await writeCloudflareStaticOutput({ root, clientDirectory: dist });
      expect(configFile).toBe(join(root, CLOUDFLARE_SPA_CONFIG));

      const written = JSON.parse(readFileSync(configFile, 'utf8'));
      expect(written).toEqual({
        name: 'my-portfolio',
        compatibility_date: '2025-04-01',
        assets: {
          directory: '../dist',
          not_found_handling: 'single-page-application',
        },
      });

      const cmd = await planDeployCommand({ root, target: 'cloudflare', fullstack: false, clientDirectory: dist });
      expect(cmd.cli).toBe('wrangler');
      expect(cmd.args).toContain('deploy');
      expect(cmd.args).toContain('--config');
      expect(cmd.args).toContain(configFile);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('respects an existing Wrangler config for Cloudflare SPA deploys', async () => {
    const root = makeTempProject();
    const dist = join(root, 'dist');
    try {
      mkdirSync(dist, { recursive: true });
      writeFileSync(join(dist, 'index.html'), '<!doctype html>');
      writeFileSync(join(root, 'wrangler.jsonc'), '{"name":"custom-site"}');

      const cmd = await planDeployCommand({ root, target: 'cloudflare', fullstack: false, clientDirectory: dist });
      expect(cmd.cli).toBe('wrangler');
      expect(cmd.args).toEqual(['deploy']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('plans fullstack Cloudflare deploys for both modern cf and legacy Wrangler builds', async () => {
    const root = makeTempProject();
    const dist = join(root, 'dist', 'client');
    try {
      mkdirSync(join(root, 'dist', 'server'), { recursive: true });
      const wranglerBuilt = join(root, 'dist', 'server', 'wrangler.json');
      writeFileSync(wranglerBuilt, '{}');
      await writeBuiltServer(root, 'cloudflare', wranglerBuilt);

      const legacyCmd = await planDeployCommand({ root, target: 'cloudflare', fullstack: true, clientDirectory: dist });
      expect(legacyCmd.cli).toBe('wrangler');
      expect(legacyCmd.args).toContain(wranglerBuilt);

      writeFileSync(join(root, 'cloudflare.config.ts'), 'export default {};');
      mkdirSync(join(root, '.cloudflare', 'output', 'v1'), { recursive: true });
      writeFileSync(join(root, CLOUDFLARE_BUILD_OUTPUT), '{}');

      const modernCmd = await planDeployCommand({ root, target: 'cloudflare', fullstack: true, clientDirectory: dist });
      expect(modernCmd.cli).toBe('cf');
      expect(modernCmd.args).toEqual(['deploy', '--prebuilt']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('prepares SPA output via prepareSpaDeployOutput for both targets', async () => {
    const root = makeTempProject();
    const dist = join(root, 'dist');
    try {
      mkdirSync(dist, { recursive: true });
      writeFileSync(join(dist, 'index.html'), '<!doctype html>');

      const cfOut = await prepareSpaDeployOutput({ root, target: 'cloudflare', clientDirectory: dist, name: 'demo' });
      expect(existsSync(cfOut)).toBe(true);

      const vercelOut = await prepareSpaDeployOutput({ root, target: 'vercel', clientDirectory: dist, base: '/app/' });
      const config = JSON.parse(readFileSync(join(vercelOut, 'config.json'), 'utf8'));
      expect(config.routes[1].dest).toBe('/app/index.html');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
