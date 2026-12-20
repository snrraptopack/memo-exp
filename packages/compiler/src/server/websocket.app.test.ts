import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import puppeteer from 'puppeteer-core';
import WebSocket from 'ws';
import { browserExecutable, closeBrowser } from '../../../../test-support/browser';
import { waitFor } from '../../../../test-support/helpers';
import { auwla } from '../project/bun';
import { parseArguments, run } from '../project/cli';
import { hostEntryModule, standaloneDeliveryModule } from './delivery';

const root = mkdtempSync(join(import.meta.dir, '../../.websocket-test-'));
const sockets = new Set<WebSocket>();
const cleanups: Array<() => void | Promise<void>> = [];

afterAll(async () => {
  for (const socket of sockets) socket.close();
  for (const cleanup of cleanups) await cleanup();
  rmSync(root, { recursive: true, force: true });
});

function write(file: string, text: string): void {
  mkdirSync(join(root, file, '..'), { recursive: true });
  writeFileSync(join(root, file), text);
}

write('index.html', '<!DOCTYPE html><div id="root"><!--ssr-outlet--></div><script type="module" src="./main.ts"></script>');
write('main.ts', `
import { openRoom } from '#server-functions';
import { $track } from '@auwla/data';
globalThis.openRoom = openRoom;
globalThis.trackRoom = $track;
`);
write('server.ts', `
import { serve } from '@auwla/server';
import { define } from './server/define';
import { App } from './App';
const app = serve({ define });
app.ssr(App);
export default Object.assign(app, { port: 0 });
`);
write('App.tsx', `export function App() { return <main>Socket fixture</main>; }`);
write('server/define.ts', `
import { createDefine } from '@auwla/server';
export const define = createDefine();
`);
write('server/functions/_middleware.ts', `
let unavailable = true;
export const middleware = [async (context, next) => {
  const cookie = context.request.headers.get('cookie');
  const viewer = context.request.headers.get('x-viewer') ?? cookie?.match(/(?:^|; )viewer=([^;]+)/)?.[1];
  if (!viewer) return new Response('Viewer required', { status: 401 });
  if (viewer === 'Retry' && unavailable) {
    unavailable = false;
    return new Response('Restarting', { status: 503 });
  }
  context.state.viewer = viewer;
  return next();
}];
`);
write('server/functions/rooms.ts', `
import { replyToSocket } from '@auwla/server';
import { define } from '../define';

const boards = new Map();
export const openRoom = define.function({
  websocket(context, room: string, options = { prefix: '' }) {
    const viewer = context.state.viewer;
    let serializations = 0;
    let closes = 0;
    return {
      initial: () => ({ count: boards.get(room) ?? 0, viewer }),
      async message(delta: number) {
        if (delta === -2) return replyToSocket({ closes });
        if (delta <= 0) return replyToSocket('DENIED_BY_ROOM');
        if (room === 'serialized-result') {
          return { toJSON(key: string) { return { key, count: ++serializations }; } };
        }
        const count = (boards.get(room) ?? 0) + delta;
        boards.set(room, count);
        const update = { count, viewer: options.prefix + viewer };
        return room === 'slow-reader' ? { ...update, padding: 'x'.repeat(512 * 1024) } : update;
      },
      close() {
        return { viewer, departed: true, closes: ++closes };
      },
    };
  },
  live: (_context, room) => ['board', room],
});
`);

const endpoint = '/_fn/rooms/openRoom';

function endpointURL(origin: URL, room: string, prefix?: string): URL {
  const url = new URL(endpoint, origin);
  url.searchParams.set('args', JSON.stringify({ room, options: prefix === undefined ? undefined : { prefix } }));
  return url;
}

function wire(origin: URL, room: string, viewer: string, prefix?: string, headers: Record<string, string> = {}) {
  const url = endpointURL(origin, room, prefix);
  url.protocol = 'ws:';
  const socket = new WebSocket(url, { headers: { ...headers, 'x-viewer': viewer } });
  sockets.add(socket);
  const frames: unknown[] = [];
  let available = Promise.withResolvers<void>();
  let closed: Error | undefined;
  socket.addEventListener('message', event => {
    frames.push(JSON.parse(String(event.data)));
    available.resolve();
  });
  socket.addEventListener('close', event => {
    sockets.delete(socket);
    closed = new Error(`The test socket closed (${event.code}): ${event.reason}`);
    available.resolve();
  });
  return {
    socket,
    async next(): Promise<unknown> {
      if (frames.length === 0 && closed === undefined) await available.promise;
      if (frames.length === 0) throw closed;
      const frame = frames.shift();
      if (frames.length === 0) available = Promise.withResolvers<void>();
      return frame;
    },
    send(id: number, value: number): void {
      socket.send(JSON.stringify({ id, value }));
    },
    close: () => socket.close(),
  };
}

async function assertRoomDelivery(origin: URL, peerOrigin = origin): Promise<void> {
  const denied = await fetch(endpointURL(origin, 'alpha'));
  expect(denied.status).toBe(401);
  const ordinary = await fetch(endpointURL(origin, 'alpha'), { headers: { 'x-viewer': 'Ada' } });
  expect(ordinary.status).toBe(426);

  const a = wire(origin, 'alpha', 'Ada', 'Dr ');
  const b = wire(peerOrigin, 'alpha', 'Ben');
  const c = wire(origin, 'another-room', 'Cyd');
  try {
    expect(await a.next()).toEqual({ type: 'ready', value: { count: 0, viewer: 'Ada' } });
    expect(await b.next()).toEqual({ type: 'ready', value: { count: 0, viewer: 'Ben' } });
    expect(await c.next()).toEqual({ type: 'ready', value: { count: 0, viewer: 'Cyd' } });

    a.send(1, -1);
    expect(await a.next()).toEqual({ type: 'result', id: 1, value: 'DENIED_BY_ROOM' });

    a.send(2, 3);
    const edit = { count: 3, viewer: 'Dr Ada' };
    expect(await a.next()).toEqual({ type: 'message', value: edit });
    expect(await a.next()).toEqual({ type: 'result', id: 2, value: edit });
    expect(await b.next()).toEqual({ type: 'message', value: edit });

    c.send(3, 1);
    expect(await c.next()).toEqual({ type: 'message', value: { count: 1, viewer: 'Cyd' } });

    const late = wire(origin, 'alpha', 'Dee');
    try {
      expect(await late.next()).toEqual({ type: 'ready', value: { count: 3, viewer: 'Dee' } });
      // A discarded upgrade calls close() without broadcasting its return value.
      // Ask the session itself before disconnecting, then check the peer's departure.
      late.send(1, -2);
      expect(await late.next()).toEqual({ type: 'result', id: 1, value: { closes: 0 } });
    } finally {
      late.close();
    }
    expect(await b.next()).toEqual({ type: 'message', value: { viewer: 'Dee', departed: true, closes: 1 } });
  } finally {
    a.close();
    b.close();
    c.close();
  }
}

async function build(runtime: 'bun' | 'cloudflare' | 'vercel-bun' | 'vercel-node'): Promise<string> {
  const out = `out-${runtime}`;
  const command = parseArguments([
    'build', 'main.ts', '--server', 'server.ts', '--server-folder', 'server', '--runtime', runtime, '--out', out,
  ], root);
  if (typeof command === 'string') throw new Error(command);
  const lines: string[] = [];
  const status = await run(command, line => lines.push(line));
  expect(status, lines.join('\n')).toBe(0);
  return join(root, out);
}

describe('WebSocket server functions', () => {
  const bunHost = async () => {
    const out = await build('bun');
    const app = (await import(pathToFileURL(join(out, 'server.js')).href)).default;
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: app.fetch, websocket: app.websocket });
    cleanups.push(() => server.stop(true));
    return { server, app };
  };

  test('Bun upgrades through middleware and broadcasts by room across its listeners', async () => {
    const { server, app } = await bunHost();
    const second = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: app.fetch, websocket: app.websocket });
    cleanups.push(() => second.stop(true));
    // A header alone cannot turn an HTTP request into a WebSocket session.
    const response = await app.fetch(new Request(endpointURL(server.url, 'alpha'), {
      headers: { 'x-viewer': 'Ada', upgrade: 'websocket' },
    }));
    expect(response.status).toBe(426);
    const crossOrigin = await fetch(endpointURL(server.url, 'alpha'), {
      headers: { 'x-viewer': 'Ada', upgrade: 'websocket', origin: 'https://other.example' },
    });
    expect(crossOrigin.status).toBe(403);
    await assertRoomDelivery(server.url, second.url);
  }, 20_000);

  test('Bun closes a peer that cannot drain room broadcasts while the sender stays connected', async () => {
    const { server } = await bunHost();
    const slow = wire(server.url, 'slow-reader', 'Slow');
    const writer = wire(server.url, 'slow-reader', 'Writer');
    try {
      await slow.next();
      await writer.next();
      slow.socket.pause();

      for (let id = 1; id <= 32 && server.pendingWebSockets === 2; id++) {
        writer.send(id, 1);
        // The slow peer can depart concurrently with the sender's response.
        for (;;) {
          const frame = await writer.next();
          if (typeof frame === 'object' && frame !== null && 'type' in frame && frame.type === 'result') break;
        }
      }

      await waitFor(() => expect(server.pendingWebSockets).toBe(1));
      expect(writer.socket.readyState).toBe(WebSocket.OPEN);
    } finally {
      slow.socket.terminate();
      writer.close();
    }
  }, 20_000);

  test('the broadcast and acknowledgement share one serialization of the handler result', async () => {
    const { server } = await bunHost();
    const sender = wire(server.url, 'serialized-result', 'Sender');
    const observer = wire(server.url, 'serialized-result', 'Observer');
    try {
      await sender.next();
      await observer.next();
      sender.send(1, 1);

      const value = { key: 'value', count: 1 };
      const frame = { type: 'message', value };
      expect(await sender.next()).toEqual(frame);
      expect(await sender.next()).toEqual({ type: 'result', id: 1, value });
      expect(await observer.next()).toEqual(frame);
    } finally {
      sender.close();
      observer.close();
    }
  }, 20_000);

  test('Node generated host passes upgrades to the installed adapter', async () => {
    write('node-host.ts', hostEntryModule('node', './server.ts'));
    const output = await Bun.build({
      entrypoints: [join(root, 'node-host.ts')],
      target: 'node',
      format: 'esm',
      outdir: join(root, 'out-node'),
      plugins: [auwla({
        client: './main.ts', server: { entry: './server.ts', folder: './server', runtime: 'node' },
        delivery: standaloneDeliveryModule(), target: 'server', root,
      })],
    });
    expect(output.success).toBe(true);
    const child = Bun.spawn(['node', output.outputs[0]!.path], { stdout: 'pipe', stderr: 'inherit' });
    cleanups.push(async () => { child.kill(); await child.exited; });
    const reader = child.stdout.getReader();
    let line = '';
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error('Node exited before listening');
        line += new TextDecoder().decode(chunk.value);
        const origin = /http:\/\/127\.0\.0\.1:\d+/.exec(line)?.[0];
        if (origin !== undefined) {
          await assertRoomDelivery(new URL(origin));
          break;
        }
      }
    } finally {
      reader.releaseLock();
    }
  }, 20_000);

  test('Cloudflare CLI config starts a Durable Object and delivers room updates in workerd', async () => {
    const out = await build('cloudflare');
    const config = JSON.parse(readFileSync(join(out, 'wrangler.json'), 'utf8'));
    const bindings = config.durable_objects.bindings as { name: string; class_name: string }[];
    // The live host first, always; the WebSocket host appended.
    expect(bindings.map((binding) => binding.class_name)).toEqual(['AuwlaLiveHost', 'AuwlaWebSocketHost']);
    expect(config.migrations.map((migration: { new_sqlite_classes: string[] }) => migration.new_sqlite_classes)).toEqual([['AuwlaLiveHost'], ['AuwlaWebSocketHost']]);
    const worker = new Miniflare(convertV4MiniflareOptions({
      modules: true,
      scriptPath: join(out, 'worker.js'),
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      durableObjects: Object.fromEntries(bindings.map((binding) => [binding.name, { className: binding.class_name, useSQLite: true }])),
    }));
    cleanups.push(() => worker.dispose());
    await assertRoomDelivery(await worker.ready);
  }, 25_000);

  test('Cloudflare per-room socketHost keeps peers with different args in the same live() room DO in workerd', async () => {
    const perRoomRoot = mkdtempSync(join(import.meta.dir, '../../.websocket-per-room-'));
    cleanups.push(() => rmSync(perRoomRoot, { recursive: true, force: true }));
    const writeFile = (file: string, text: string): void => {
      mkdirSync(join(perRoomRoot, file, '..'), { recursive: true });
      writeFileSync(join(perRoomRoot, file), text);
    };

    writeFile('index.html', '<!DOCTYPE html><div id="root"><!--ssr-outlet--></div><script type="module" src="./main.ts"></script>');
    writeFile('main.ts', `import { openRoom } from '#server-functions'; globalThis.openRoom = openRoom;`);
    writeFile('App.tsx', `export function App() { return <main>Per-room fixture</main>; }`);
    writeFile('server/define.ts', `
import { createDefine } from '@auwla/server';
export const define = createDefine();
`);
    writeFile('server.ts', `
import { serve } from '@auwla/server';
import { define } from './server/define';
import { App } from './App';
const app = serve({
  define,
  live: {
    socketHost: 'per-room',
    partition: (request) => request.headers.get('x-tenant') ?? undefined,
  },
});
app.ssr(App);
export default app;
`);
    writeFile('server/functions/_middleware.ts', `
// Tracks middleware executions per join ticket: a one-use ticket must only run once during upgrade
// (inside the target Durable Object), never twice across Worker probe + Durable Object upgrade.
const ticketRuns = new Map();
export const middleware = [async (context, next) => {
  const ticket = context.request.headers.get('x-ticket');
  if (!ticket) return new Response('Ticket required', { status: 401 });
  const runs = (ticketRuns.get(ticket) ?? 0) + 1;
  ticketRuns.set(ticket, runs);
  if (context.request.headers.get('x-one-use') === '1' && runs > 1) {
    return new Response('Ticket already consumed', { status: 409 });
  }
  context.state.viewer = context.request.headers.get('x-viewer') ?? 'anon';
  context.state.ticketRuns = runs;
  return next();
}];
`);
    writeFile('server/functions/rooms.ts', `
import { define } from '../define';
const counts = new Map();
export const openRoom = define.function({
  websocket(context, room: string, options = { prefix: '' }) {
    const viewer = context.state.viewer;
    const ticketRuns = context.state.ticketRuns;
    const doId = String(context.platform?.executionCtx?.id ?? 'worker');
    const bucket = doId + ':' + room;
    return {
      initial: () => ({ count: counts.get(bucket) ?? 0, viewer, doId, ticketRuns }),
      message(delta: number) {
        const count = (counts.get(bucket) ?? 0) + delta;
        counts.set(bucket, count);
        return { count, viewer: options.prefix + viewer, doId };
      },
    };
  },
  live: (_context, room) => ['board', room],
});
`);

    const command = parseArguments(['build', 'main.ts', '--server', 'server.ts', '--server-folder', 'server', '--runtime', 'cloudflare', '--out', 'out'], perRoomRoot);
    if (typeof command === 'string') throw new Error(command);
    const lines: string[] = [];
    expect(await run(command, (line) => lines.push(line)), lines.join('\n')).toBe(0);
    const out = join(perRoomRoot, 'out');
    const config = JSON.parse(readFileSync(join(out, 'wrangler.json'), 'utf8'));
    const bindings = config.durable_objects.bindings as { name: string; class_name: string }[];

    const worker = new Miniflare(convertV4MiniflareOptions({
      modules: true,
      scriptPath: join(out, 'worker.js'),
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      durableObjects: Object.fromEntries(bindings.map((binding) => [binding.name, { className: binding.class_name, useSQLite: true }])),
    }));
    cleanups.push(() => worker.dispose());
    const origin = await worker.ready;

    // Alice and Bob pass DIFFERENT serialized `args` (`prefix: 'A:'` vs `prefix: 'B:'`) for the
    // SAME `live()` room (`['board', 'lobby']`) on tenant `acme`.
    const alice = wire(origin, 'lobby', 'Alice', 'A:', { 'x-tenant': 'acme', 'x-ticket': 't-alice', origin: origin.origin });
    const bob = wire(origin, 'lobby', 'Bob', 'B:', { 'x-tenant': 'acme', 'x-ticket': 't-bob', origin: origin.origin });
    const carolOtherTenant = wire(origin, 'lobby', 'Carol', 'C:', { 'x-tenant': 'globex', 'x-ticket': 't-carol', origin: origin.origin });
    const daveOtherRoom = wire(origin, 'kitchen', 'Dave', 'D:', { 'x-tenant': 'acme', 'x-ticket': 't-dave', origin: origin.origin });
    // Strict one-use ticket upgrade: fails with 409 if middleware ran on both Worker and DO!
    const oneUse = wire(origin, 'lobby', 'Eve', 'E:', { 'x-tenant': 'acme', 'x-ticket': 't-one-use', 'x-one-use': '1', origin: origin.origin });

    const aliceInit = await alice.next() as { type: string; value: { count: number; viewer: string; doId: string; ticketRuns: number } };
    const bobInit = await bob.next() as { type: string; value: { count: number; viewer: string; doId: string; ticketRuns: number } };
    const carolInit = await carolOtherTenant.next() as { type: string; value: { count: number; viewer: string; doId: string; ticketRuns: number } };
    const daveInit = await daveOtherRoom.next() as { type: string; value: { count: number; viewer: string; doId: string; ticketRuns: number } };
    const oneUseInit = await oneUse.next() as { type: string; value: { count: number; viewer: string; doId: string; ticketRuns: number } };

    // Middleware ran EXACTLY ONCE per upgrade (not twice across Worker + DO).
    expect(aliceInit.value.ticketRuns).toBe(1);
    expect(bobInit.value.ticketRuns).toBe(1);
    expect(oneUseInit.value.ticketRuns).toBe(1);
    oneUse.close();

    // Alice and Bob landed on the EXACT SAME AuwlaWebSocketHost Durable Object in workerd!
    expect(aliceInit.value.doId).toBe(bobInit.value.doId);
    // Different tenant and different room each landed on their own Durable Object!
    expect(carolInit.value.doId).not.toBe(aliceInit.value.doId);
    expect(daveInit.value.doId).not.toBe(aliceInit.value.doId);

    // Alice sends a message -> Bob receives it on the same DO!
    alice.send(1, 2);
    const aliceEdit = { count: 2, viewer: 'A:Alice', doId: aliceInit.value.doId };
    expect(await alice.next()).toEqual({ type: 'message', value: aliceEdit });
    expect(await alice.next()).toEqual({ type: 'result', id: 1, value: aliceEdit });
    expect(await bob.next()).toEqual({ type: 'message', value: aliceEdit });

    // Carol on `globex` is on a separate DO: isolated state (starts at 0) and does not broadcast to Alice/Bob.
    carolOtherTenant.send(2, 5);
    const carolEdit = { count: 5, viewer: 'C:Carol', doId: carolInit.value.doId };
    expect(await carolOtherTenant.next()).toEqual({ type: 'message', value: carolEdit });
    expect(await carolOtherTenant.next()).toEqual({ type: 'result', id: 2, value: carolEdit });

    // Confirm Bob (on `acme`) did not receive Carol's message by sending one more from Alice.
    alice.send(3, 1);
    const aliceSecond = { count: 3, viewer: 'A:Alice', doId: aliceInit.value.doId };
    expect(await alice.next()).toEqual({ type: 'message', value: aliceSecond });
    expect(await alice.next()).toEqual({ type: 'result', id: 3, value: aliceSecond });
    expect(await bob.next()).toEqual({ type: 'message', value: aliceSecond });

    alice.close();
    bob.close();
    carolOtherTenant.close();
    daveOtherRoom.close();
  }, 30_000);

  test('Vercel Bun output serves native WebSockets through middleware', async () => {
    await build('vercel-bun');
    const entry = pathToFileURL(join(root, '.vercel/output/functions/ssr.func/index.mjs')).href;
    const { default: server } = await import(entry);
    const proxied = wire(server.url, 'proxied', 'Proxy', undefined, {
      origin: `https://${server.url.host}`,
      'x-forwarded-proto': 'https',
    });

    await (async () => {
      expect(await proxied.next()).toEqual({ type: 'ready', value: { count: 0, viewer: 'Proxy' } });
      await assertRoomDelivery(server.url);
    })().finally(() => {
      proxied.close();
      server.stop(true);
    });
  }, 20_000);

  test('Vercel Node output exports a server that accepts upgrades', async () => {
    await build('vercel-node');
    const entry = pathToFileURL(join(root, '.vercel/output/functions/ssr.func/index.mjs')).href;
    const child = Bun.spawn(['node', '--input-type=module', '-e', `
      import { once } from 'node:events';
      const { default: server } = await import(${JSON.stringify(entry)});
      if (!server.listening) {
        await once(server, 'listening');
      }
      console.log('http://127.0.0.1:' + server.address().port);
    `], { stdout: 'pipe', stderr: 'inherit' });
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    await (async () => {
      let text = '';
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) {
          throw new Error('Vercel Node entry exited before listening');
        }
        text += decoder.decode(chunk.value, { stream: true });
        const origin = /http:\/\/127\.0\.0\.1:\d+/.exec(text)?.[0];
        if (origin !== undefined) {
          await assertRoomDelivery(new URL(origin));
          return;
        }
      }
    })().finally(async () => {
      reader.releaseLock();
      child.kill();
      await child.exited;
    });
  }, 20_000);

  const chrome = browserExecutable();

  test.skipIf(chrome === null)('one browser tab recovers from a 503 on its first room upgrade', async () => {
    const { server } = await bunHost();
    const browser = await puppeteer.launch({ executablePath: chrome!, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await (async () => {
      await page.goto(server.url.href);
      await page.waitForFunction('typeof globalThis.openRoom === "function"');
      const result = await page.evaluate(`(async () => {
        document.cookie = 'viewer=Retry';
        const room = openRoom('retry');
        const snapshot = await room.ready;
        const edit = await room.send(1);
        room.close();
        return { snapshot, edit };
      })()`);
      expect(result).toEqual({ snapshot: { count: 0, viewer: 'Retry' }, edit: { count: 1, viewer: 'Retry' } });
    })().finally(() => closeBrowser(browser));
  }, 25_000);

  test.skipIf(chrome === null)('browser facade tracks state, correlates replies and rereads after reconnect', async () => {
    const { server, app } = await bunHost();
    const browser = await puppeteer.launch({ executablePath: chrome!, args: ['--no-sandbox'] });
    try {
      const page = await browser.newPage();
      await page.goto(server.url.href);
      await page.waitForFunction('typeof globalThis.openRoom === "function"');
      const initial = await page.evaluate(`(async () => {
        document.cookie = 'viewer=Browser';
        globalThis.room = openRoom('browser');
        globalThis.events = [];
        room.onMessage(value => events.push(value));
        const connecting = trackRoom(room).status;
        const snapshot = await room.ready;
        const privateResult = await room.send(0);
        const edit = await room.send(7);
        return { connecting, open: trackRoom(room).status, snapshot, privateResult, edit, events };
      })()`);
      const snapshot = { count: 0, viewer: 'Browser' };
      const edit = { count: 7, viewer: 'Browser' };
      expect(initial).toEqual({ connecting: 'connecting', open: 'open', snapshot, privateResult: 'DENIED_BY_ROOM', edit, events: [snapshot, edit] });

      await app.closeSockets();
      await page.waitForFunction('events.length === 3 && trackRoom(room).status === "open"');
      expect(await page.evaluate('events[2]')).toEqual(edit);
      expect(await page.evaluate('room.close(); trackRoom(room).status')).toBe('closed');
    } finally {
      await closeBrowser(browser);
    }
  }, 25_000);
});
