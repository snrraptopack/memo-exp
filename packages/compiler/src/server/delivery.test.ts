/** The module a built server starts from: the options a Bun server gets from it. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deliveryModule, hostEntryModule } from './delivery';

let folder: string;

beforeAll(() => {
  // Inside the repository: a host imports `@auwla/adapters`, found from here.
  const parent = join(import.meta.dir, '../../tests/out');
  mkdirSync(parent, { recursive: true });
  folder = mkdtempSync(join(parent, 'host-entry-'));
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
  const built = await Bun.build({ entrypoints: [join(folder, 'node-host.ts')], target: 'node', format: 'esm', outdir: join(folder, 'node-out'), external: ['@auwla/adapters/node'] });
  expect(built.success).toBe(true);
  const adapters = join(import.meta.dir, '../../../adapters/dist/node.js');
  const entry = built.outputs[0]!.path;
  writeFileSync(entry, (await Bun.file(entry).text()).replace('@auwla/adapters/node', pathToFileURL(adapters).href));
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

// FINALIZE P3: the Node host's connection limits, and the entry's own.
it('limits a Node request\'s headers, and keeps the limits an entry sets', async () => {
  writeFileSync(join(folder, 'node-limits.ts'), `
    export default {
      port: 0,
      fetch: () => new Response('ok'),
      maxHeaderSize: process.env.LIMITS === 'own' ? 64 * 1024 : undefined,
      keepAliveTimeout: process.env.LIMITS === 'own' ? 300 : undefined,
    };
  `);
  writeFileSync(join(folder, 'node-limits-host.ts'), hostEntryModule('node', './node-limits.ts'));
  const built = await Bun.build({ entrypoints: [join(folder, 'node-limits-host.ts')], target: 'node', format: 'esm', outdir: join(folder, 'node-limits-out'), external: ['@auwla/adapters/node'] });
  expect(built.success).toBe(true);
  const adapters = join(import.meta.dir, '../../../adapters/dist/node.js');
  const entry = built.outputs[0]!.path;
  writeFileSync(entry, (await Bun.file(entry).text()).replace('@auwla/adapters/node', pathToFileURL(adapters).href));
  const run = async (limits: string, check: (port: string) => Promise<void>) => {
    const child = Bun.spawn(['node', entry], { stdout: 'pipe', stderr: 'inherit', env: { ...process.env, LIMITS: limits } });
    const reader = child.stdout.getReader();
    let line = '';
    while (!/:\d+/.test(line)) line += new TextDecoder().decode((await reader.read()).value);
    await check(/:(\d+)/.exec(line)![1]!);
    child.kill();
    await child.exited;
  };
  const long = 'x'.repeat(20 * 1024);
  await run('default', async (port) => {
    expect((await fetch(`http://127.0.0.1:${port}/?q=${long}`)).status).toBe(431);
    expect((await fetch(`http://127.0.0.1:${port}/`, { headers: { 'x-long': long } })).status).toBe(431);
    expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200);
  });
  await run('own', async (port) => {
    expect((await fetch(`http://127.0.0.1:${port}/?q=${long}`)).status).toBe(200);
    // The connection closes 300 ms after its answer, not 65 s.
    const closed = await new Promise<number>((resolve) => {
      let answered = 0;
      const socket = connect(Number(port), '127.0.0.1', () => {
        socket.write('GET / HTTP/1.1\r\nhost: localhost\r\n\r\n');
      });
      socket.on('data', () => { answered ||= performance.now(); });
      socket.on('close', () => resolve(performance.now() - answered));
    });
    expect(closed).toBeGreaterThan(200);
    expect(closed).toBeLessThan(5000);
  });
});

it('keeps an idle timeout of 0, which turns it off', async () => {
  expect((await bunHost('off', 'idleTimeout: 0')).idleTimeout).toBe(0);
});

// FINALIZE P1: on SIGTERM a built server refuses new requests, ends its live streams so browsers
// reconnect, lets running requests finish, runs the entry's `dispose`, and exits. The Bun host's
// shutdown is driven directly: Windows can't send a child process SIGTERM.
it('stops a Bun server cleanly: live streams end, a running request finishes, dispose runs', async () => {
  writeFileSync(join(folder, 'stopping.ts'), `
    export const log: string[] = [];
    let releaseSlow = () => {};
    export function finishSlow() { releaseSlow(); }
    export default {
      shutdownTimeout: 5000,
      fetch(request: Request) {
        const path = new URL(request.url).pathname;
        if (path === '/live') return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: 1\\n\\n')); } }),
          { headers: { 'content-type': 'text/event-stream' } });
        if (path === '/slow') return new Promise((resolve) => { releaseSlow = () => resolve(new Response('slow done')); });
        return new Response('ok');
      },
    };
    export async function dispose() { log.push('disposed'); }
  `);
  writeFileSync(join(folder, 'stopping-host.ts'), hostEntryModule('bun', './stopping.ts'));
  const module = await import(pathToFileURL(join(folder, 'stopping-host.ts')).href) as {
    default: { fetch: (request: Request, server: unknown) => Promise<Response> } & Record<symbol, () => Promise<void>>;
    log: string[]; finishSlow: () => void;
  };
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request, bun) => module.default.fetch(request, bun) });
  const origin = `http://127.0.0.1:${server.port}`;
  const live = await fetch(origin + '/live', { headers: { 'x-aw-stream': 'live' } });
  const reader = live.body!.getReader();
  await reader.read();
  const slow = fetch(origin + '/slow').then((response) => response.text());
  await Bun.sleep(50);

  const stopped = module.default[Symbol.for('auwla.shutdown')]!();
  // The live stream ends at once, cleanly, so its browser reconnects.
  expect((await reader.read()).done).toBe(true);
  expect(module.log).toEqual([]);
  module.finishSlow();
  expect(await slow).toBe('slow done');
  await stopped;
  expect(module.log).toEqual(['disposed']);
  // No longer listening.
  expect(await fetch(origin + '/').then(() => 'answered', () => 'refused')).toBe('refused');
});

// Windows can't send a child process SIGTERM, so the fixture raises it in the process itself
// (`/stop`), which runs the host's own handler.
it('stops a Node server cleanly on SIGTERM', async () => {
  writeFileSync(join(folder, 'node-stopping.ts'), `
    import { writeFileSync } from 'node:fs';
    export default {
      port: 0,
      fetch(request: Request) {
        const path = new URL(request.url).pathname;
        if (path === '/slow') return new Promise((resolve) => setTimeout(() => resolve(new Response('slow done')), 300));
        if (path === '/stop') { setTimeout(() => process.emit('SIGTERM'), 0); return new Response('stopping'); }
        return new Response('ok');
      },
    };
    export function dispose() { writeFileSync(${JSON.stringify(join(folder, 'node-disposed.txt'))}, 'yes'); }
  `);
  writeFileSync(join(folder, 'node-stopping-host.ts'), hostEntryModule('node', './node-stopping.ts'));
  const built = await Bun.build({ entrypoints: [join(folder, 'node-stopping-host.ts')], target: 'node', format: 'esm', outdir: join(folder, 'node-stopping-out'), external: ['@auwla/adapters/node'] });
  expect(built.success).toBe(true);
  const adapters = join(import.meta.dir, '../../../adapters/dist/node.js');
  const entry = built.outputs[0]!.path;
  writeFileSync(entry, (await Bun.file(entry).text()).replace('@auwla/adapters/node', pathToFileURL(adapters).href));
  const child = Bun.spawn(['node', entry], { stdout: 'pipe', stderr: 'inherit' });
  const reader = child.stdout.getReader();
  let line = '';
  while (!/:\d+/.test(line)) line += new TextDecoder().decode((await reader.read()).value);
  const port = /:(\d+)/.exec(line)![1];
  const slow = fetch(`http://127.0.0.1:${port}/slow`).then((response) => response.text());
  await Bun.sleep(50);
  expect(await (await fetch(`http://127.0.0.1:${port}/stop`)).text()).toBe('stopping');
  expect(await slow).toBe('slow done');
  expect(await child.exited).toBe(0);
  expect(await Bun.file(join(folder, 'node-disposed.txt')).text()).toBe('yes');
});

// FINALIZE P6: the server takes the base off its own endpoints, so it is told the base.
it('tells the server the path the client is served below, but not `/` or a URL', () => {
  const delivery = (base?: string) => deliveryModule({ runtime: 'node', document: '<!--ssr-outlet-->', files: [], ...(base === undefined ? {} : { base }) });
  expect(delivery('/app/')).toContain('base: "/app",');
  expect(deliveryModule({ runtime: 'cloudflare', document: '', files: [], base: '/app/' })).toContain('base: "/app",');
  for (const base of [undefined, '/', './', 'https://cdn.test/']) expect(delivery(base)).not.toContain('\n  base:');
});
