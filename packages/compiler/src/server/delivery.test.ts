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

it('keeps an idle timeout of 0, which turns it off', async () => {
  expect((await bunHost('off', 'idleTimeout: 0')).idleTimeout).toBe(0);
});
