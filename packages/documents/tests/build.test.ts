import { expect, it } from 'bun:test';
import { join } from 'node:path';
import viteAdapter from '@auwla/vite';
import { build } from 'vite';
import { auwla as bunPlugin } from '../../compiler/src/project/bun';

const root = join(import.meta.dirname, 'fixtures', 'guide');

it('builds the same document graph through Vite and Bun with their ordinary project options', async () => {
  const vite = await build({
    root,
    configFile: false,
    logLevel: 'error',
    plugins: [viteAdapter({ clientEntry: 'src/main.ts' })],
    build: { write: false, minify: false },
  });
  const viteCode = (Array.isArray(vite) ? vite : [vite])
    .flatMap((item) => 'output' in item ? item.output : [])
    .flatMap((output) => output.type === 'chunk' ? [output.code] : [])
    .join('\n');

  const bun = await Bun.build({
    entrypoints: [join(root, 'src/main.ts')], target: 'browser',
    plugins: [bunPlugin({ root, client: 'src/main.ts' })],
  });
  expect(bun.success).toBe(true);
  const bunCode = await bun.outputs[0]!.text();

  for (const code of [viteCode, bunCode]) {
    expect(code).toContain('Document imports work');
    expect(code).toContain('document-imports-work');
    expect(code).toContain('Count:');
    expect(code).not.toContain('react/jsx-runtime');
  }
}, 20_000);
