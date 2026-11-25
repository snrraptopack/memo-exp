/** The module a built server starts from: the options a Bun server gets from it. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hostEntryModule } from './delivery';

let folder: string;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'host-entry-'));
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** The default export of a Bun host around a backend with these options. */
async function bunHost(name: string, options: string): Promise<Record<string, unknown>> {
  writeFileSync(join(folder, `${name}.ts`), `export default { fetch: () => new Response('ok'), ${options} };`);
  writeFileSync(join(folder, `${name}-host.ts`), hostEntryModule('bun', `./${name}.ts`));
  const host = await import(pathToFileURL(join(folder, `${name}-host.ts`)).href) as { default: Record<string, unknown> };
  return host.default;
}

it('gives a backend that sets no idle timeout one that live heartbeats fit into', async () => {
  expect((await bunHost('plain', '')).idleTimeout).toBe(120);
});

it('keeps the idle timeout and the other options a backend sets', async () => {
  const host = await bunHost('set', 'idleTimeout: 30, port: 4000');
  expect(host.idleTimeout).toBe(30);
  expect(host.port).toBe(4000);
});

it('has a Node server listen on every address unless the backend names one', async () => {
  writeFileSync(join(folder, 'node-backend.ts'), `export default { fetch: () => new Response('node'), port: 0 };`);
  writeFileSync(join(folder, 'node-host.ts'), hostEntryModule('node', './node-backend.ts'));
  const built = await Bun.build({ entrypoints: [join(folder, 'node-host.ts')], target: 'node', format: 'esm', outdir: join(folder, 'node-out'), external: ['@memoized-dom/adapters/node'] });
  expect(built.success).toBe(true);
  const adapters = join(import.meta.dir, '../../../adapters/dist/node.js');
  const entry = built.outputs[0]!.path;
  writeFileSync(entry, (await Bun.file(entry).text()).replace('@memoized-dom/adapters/node', pathToFileURL(adapters).href));
  const child = Bun.spawn(['node', entry], { stdout: 'pipe', stderr: 'inherit' });
  const reader = child.stdout.getReader();
  let line = '';
  while (!/:\d+/.test(line)) line += new TextDecoder().decode((await reader.read()).value);
  const port = /:(\d+)/.exec(line)![1];
  const answers = await Promise.all(['127.0.0.1', '[::1]'].map(address =>
    fetch(`http://${address}:${port}/`).then(response => response.text(), () => 'unreachable')));
  child.kill();
  await child.exited;
  expect(line).toContain(`http://127.0.0.1:${port}`);
  expect(answers).toEqual(['node', 'node']);
});

it('keeps an idle timeout of 0, which turns it off', async () => {
  expect((await bunHost('off', 'idleTimeout: 0')).idleTimeout).toBe(0);
});
