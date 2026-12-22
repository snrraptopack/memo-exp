import { expect, test } from 'bun:test';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');

function dryRun(registry: Record<string, string | number>, ...packages: string[]) {
  return Bun.spawnSync([
    process.execPath,
    '--eval',
    `
const registry = ${JSON.stringify(registry)};
globalThis.fetch = async input => {
  const url = new URL(input);
  if (url.origin !== 'https://registry.npmjs.org') {
    throw new Error('Unexpected registry: ' + url);
  }
  const version = registry[decodeURIComponent(url.pathname.slice(1))];
  if (typeof version === 'string') {
    return Response.json({ 'dist-tags': { latest: version } });
  }
  return new Response(null, { status: version ?? 404 });
};
await import('./scripts/pack-release.ts');
`,
    '--',
    '--dry-run',
    ...packages,
  ], { cwd: root, stdout: 'pipe', stderr: 'pipe' });
}

test('pack uses the public latest tag and lets an explicit version override it', () => {
  const result = dryRun({
    '@auwla/adapters': '1.2.3',
    '@auwla/compiler': 503,
  }, 'adapters', 'compiler@2.0.0');

  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString().trim().split(/\r?\n/)).toEqual([
    '@auwla/adapters@1.2.3',
    '@auwla/compiler@2.0.0',
  ]);
});

test('pack uses the workspace version for a package that has never been published', async () => {
  const manifest = await Bun.file(resolve(root, 'packages/adapters/package.json')).json();
  const result = dryRun({}, 'adapters');

  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString().trim()).toBe(`${manifest.name}@${manifest.version}`);
});

test('pack stops when npm cannot provide the published version', () => {
  const result = dryRun({ '@auwla/adapters': 503 }, 'adapters');

  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain('Could not check @auwla/adapters on npm (HTTP 503).');
  expect(result.stdout.toString()).toBe('');
});
