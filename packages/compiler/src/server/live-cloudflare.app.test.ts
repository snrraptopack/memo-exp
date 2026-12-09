/**
 * Live data on Cloudflare Workers, in real workerd (FINALIZE L6): the built Worker runs as two
 * workers, so that the isolate a change is made in is not the one holding the live reader, as on
 * Cloudflare. The front worker sends live reads to the live host (a Durable Object of the other),
 * and a mutation or a `define.invalidate` made on the front reaches the reader through the bus, with
 * the mutation's stamp, so a page can confirm its own change.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import WebSocket from 'ws';
import { parseArguments, run } from '../project/cli';

const root = mkdtempSync(join(import.meta.dir, '../../.live-cloudflare-test-'));
const cleanups: Array<() => void | Promise<void>> = [];

afterAll(async () => {
  for (const cleanup of cleanups) await cleanup();
  if (process.env.KEEP_LIVE_FIXTURE === undefined) rmSync(root, { recursive: true, force: true });
});

function write(file: string, text: string): void {
  mkdirSync(join(root, file, '..'), { recursive: true });
  writeFileSync(join(root, file), text);
}

write('index.html', '<!DOCTYPE html><div id="root"><!--ssr-outlet--></div><script type="module" src="./main.ts"></script>');
write('main.ts', `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`);
write('App.tsx', 'export function App() { return <main>Live fixture</main>; }');
write('server.ts', `
import { serve } from '@auwla/server';
import { define } from './server/define';
import { App } from './App';
const app = serve({ define });
app.post('/webhook', async ({ platform }) => {
  await platform.env.DATA.put('count', String(Number(await platform.env.DATA.get('count') ?? 0) + 10));
  define.invalidate(['counter']);
  return new Response(null, { status: 204 });
});
app.ssr(App);
export default app;
`);
write('server/define.ts', `
import { createDefine } from '@auwla/server';
export const define = createDefine();
`);
// The data both workers see is in KV, as a database would be. Where each call ran is in its answer:
// a Durable Object's state has an id, a Worker's execution context doesn't.
write('server/functions/counter.ts', `
import { define } from '../define';
const where = (context) => typeof context.platform?.executionCtx?.id === 'object' ? 'live host' : 'worker';
const current = async (context) => Number(await context.platform.env.DATA.get('count') ?? 0);
export const count = define.function({
  async get(context) { return { count: await current(context), where: where(context) }; },
  live: () => ['counter'],
});
export const add = define.function({
  async post(context) {
    const next = await current(context) + 1;
    await context.platform.env.DATA.put('count', String(next));
    return { count: next, where: where(context) };
  },
  updates: () => ['counter'],
});
`);

const decoder = new TextDecoder();

interface Frame { value: { count: number; where: string }; stamp: { epoch: string; covers?: Record<string, number> } }

/** The next value frame of a live stream. */
async function nextFrame(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<Frame> {
  let text = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error('The live stream ended');
    text += decoder.decode(chunk.value, { stream: true });
    const end = text.indexOf('\n\n');
    if (end === -1) continue;
    const block = text.slice(0, end);
    text = text.slice(end + 2);
    const data = block.split('\n').find((line) => line.startsWith('data: '));
    if (block.startsWith('event: value') && data !== undefined) return JSON.parse(data.slice(6)) as Frame;
  }
}

describe('live data on Cloudflare Workers', () => {
  test('a change made in one isolate reaches a live reader held by the live host', async () => {
    const command = parseArguments(['build', 'main.ts', '--server', 'server.ts', '--server-folder', 'server', '--runtime', 'cloudflare', '--out', 'out'], root);
    if (typeof command === 'string') throw new Error(command);
    const lines: string[] = [];
    expect(await run(command, (line) => lines.push(line)), lines.join('\n')).toBe(0);
    const out = join(root, 'out');
    const config = JSON.parse(readFileSync(join(out, 'wrangler.json'), 'utf8'));
    expect(config.durable_objects.bindings).toEqual([{ name: 'AUWLA_LIVE', class_name: 'AuwlaLiveHost' }]);
    expect(config.migrations).toEqual([{ tag: 'auwla-live-v1', new_sqlite_classes: ['AuwlaLiveHost'] }]);

    const worker = (name: string, durableObjects: Record<string, unknown>) => ({
      name,
      modules: true,
      scriptPath: join(out, 'worker.js'),
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      kvNamespaces: { DATA: 'data' },
      durableObjects,
    });
    const miniflare = new Miniflare(convertV4MiniflareOptions({
      workers: [
        // The first worker answers requests; its live host is the second worker's Durable Object.
        worker('front', { AUWLA_LIVE: { className: 'AuwlaLiveHost', scriptName: 'host', useSQLite: true } }),
        worker('host', { AUWLA_LIVE: { className: 'AuwlaLiveHost', useSQLite: true } }),
      ],
    } as never));
    cleanups.push(() => miniflare.dispose());
    const origin = await miniflare.ready;

    const live = await fetch(new URL('/_fn/counter/count', origin), { headers: { 'x-aw-stream': 'live' } });
    expect(live.status).toBe(200);
    const reader = live.body!.getReader();
    cleanups.push(() => reader.cancel().catch(() => {}));
    const first = await nextFrame(reader);
    expect(first.value).toEqual({ count: 0, where: 'live host' });

    // A mutation answered by the front worker.
    const answer = await fetch(new URL('/_fn/counter/add', origin), { method: 'POST', headers: { origin: origin.origin } });
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ count: 1, where: 'worker' });
    const [stamp] = JSON.parse(answer.headers.get('x-aw-updates')!) as { epoch: string; revision: number }[];
    const changed = await nextFrame(reader);
    expect(changed.value).toEqual({ count: 1, where: 'live host' });
    // The live host's hub is another than the front's, and says it includes the front's change.
    expect(changed.stamp.epoch).not.toBe(stamp!.epoch);
    expect(changed.stamp.covers?.[stamp!.epoch]).toBe(stamp!.revision);

    // define.invalidate from an ordinary request, as a webhook makes, after its answer is sent.
    expect((await fetch(new URL('/webhook', origin), { method: 'POST' })).status).toBe(204);
    expect((await nextFrame(reader)).value).toEqual({ count: 11, where: 'live host' });
  }, 60_000);

  test('partitioned + sharded live hosts isolate tenants, deliver global invalidations, and support WS /_aw/live in workerd', async () => {
    const partRoot = mkdtempSync(join(import.meta.dir, '../../.live-cloudflare-part-'));
    cleanups.push(() => {
      if (process.env.KEEP_LIVE_FIXTURE === undefined) rmSync(partRoot, { recursive: true, force: true });
    });
    const writePart = (file: string, text: string): void => {
      mkdirSync(join(partRoot, file, '..'), { recursive: true });
      writeFileSync(join(partRoot, file), text);
    };

    writePart('index.html', '<!DOCTYPE html><div id="root"><!--ssr-outlet--></div><script type="module" src="./main.ts"></script>');
    writePart('main.ts', `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`);
    writePart('App.tsx', 'export function App() { return <main>Partitioned fixture</main>; }');
    writePart('server/define.ts', `
import { createDefine } from '@auwla/server';
export const define = createDefine();
`);
    writePart('server.ts', `
import { serve } from '@auwla/server';
import { define } from './server/define';
import { App } from './App';
const app = serve({
  define,
  liveHeartbeatInterval: 150,
  live: {
    shards: 2,
    partition: (request) => new URL(request.url).searchParams.get('tenant') ?? request.headers.get('x-tenant') ?? undefined,
  },
});
app.post('/global-webhook', async ({ platform }) => {
  const prev = Number(await platform.env.DATA.get('global') ?? 0);
  await platform.env.DATA.put('global', String(prev + 100));
  // Global invalidation with NO partition must reach all active partitioned DOs.
  define.invalidate(['counter']);
  return new Response(null, { status: 204 });
});
app.get('/active-hosts', async ({ platform }) => {
  const hosts = await platform.env.AUWLA_LIVE.getByName('application:0').activeHosts();
  return Response.json({ hosts });
});
app.ssr(App);
export default app;
`);
    writePart('server/functions/counter.ts', `
import { define } from '../define';
const tenantOf = (context) => context.request.headers.get('x-tenant') ?? context.url.searchParams.get('tenant') ?? 'default';
const readVal = async (context) => {
  const tenant = tenantOf(context);
  const local = Number(await context.platform.env.DATA.get('count:' + tenant) ?? 0);
  const global = Number(await context.platform.env.DATA.get('global') ?? 0);
  return { tenant, count: local + global, doId: String(context.platform?.executionCtx?.id ?? 'worker') };
};
export const count = define.function({
  async get(context, tenant?: string) { void tenant; return await readVal(context); },
  live: () => ['counter'],
});
export const add = define.function({
  async post(context) {
    const tenant = tenantOf(context);
    const next = Number(await context.platform.env.DATA.get('count:' + tenant) ?? 0) + 1;
    await context.platform.env.DATA.put('count:' + tenant, String(next));
    return { tenant, count: next };
  },
  updates: () => ['counter'],
});
`);

    const command = parseArguments(['build', 'main.ts', '--server', 'server.ts', '--server-folder', 'server', '--runtime', 'cloudflare', '--out', 'out'], partRoot);
    if (typeof command === 'string') throw new Error(command);
    const lines: string[] = [];
    expect(await run(command, (line) => lines.push(line)), lines.join('\n')).toBe(0);
    const out = join(partRoot, 'out');
    const config = JSON.parse(readFileSync(join(out, 'wrangler.json'), 'utf8'));

    const worker = (name: string, durableObjects: Record<string, unknown>) => ({
      name,
      modules: true,
      scriptPath: join(out, 'worker.js'),
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      kvNamespaces: { DATA: 'part-data' },
      durableObjects,
    });
    const miniflare = new Miniflare(convertV4MiniflareOptions({
      workers: [
        worker('front', { AUWLA_LIVE: { className: 'AuwlaLiveHost', scriptName: 'host', useSQLite: true } }),
        worker('host', { AUWLA_LIVE: { className: 'AuwlaLiveHost', useSQLite: true } }),
      ],
    } as never));
    cleanups.push(() => miniflare.dispose());
    const origin = await miniflare.ready;

    // 1. Open SSE live readers for two tenants (`acme` and `globex`) with identical live keys (`['counter']`).
    const acmeStream = await fetch(new URL('/_fn/counter/count', origin), {
      headers: { 'x-aw-stream': 'live', 'x-tenant': 'acme' },
    });
    const globexStream = await fetch(new URL('/_fn/counter/count', origin), {
      headers: { 'x-aw-stream': 'live', 'x-tenant': 'globex' },
    });
    expect(acmeStream.status).toBe(200);
    expect(globexStream.status).toBe(200);
    const acmeReader = acmeStream.body!.getReader();
    const globexReader = globexStream.body!.getReader();
    cleanups.push(() => acmeReader.cancel().catch(() => {}));
    cleanups.push(() => globexReader.cancel().catch(() => {}));

    const acmeInit = await nextFrame(acmeReader) as unknown as { value: { tenant: string; count: number; doId: string } };
    const globexInit = await nextFrame(globexReader) as unknown as { value: { tenant: string; count: number; doId: string } };
    expect(acmeInit.value.tenant).toBe('acme');
    expect(acmeInit.value.count).toBe(0);
    expect(globexInit.value.tenant).toBe('globex');
    expect(globexInit.value.count).toBe(0);
    // Distinct tenant partitions run on separate Durable Objects in real workerd.
    expect(acmeInit.value.doId).not.toBe('worker');
    expect(globexInit.value.doId).not.toBe('worker');
    expect(acmeInit.value.doId).not.toBe(globexInit.value.doId);

    // 2. Partitioned mutation for `acme` updates `acme` only (does not wake `globex`).
    const addAcme = await fetch(new URL('/_fn/counter/add', origin), {
      method: 'POST',
      headers: { origin: origin.origin, 'x-tenant': 'acme' },
    });
    expect(addAcme.status).toBe(200);
    const acmeUpdated = await nextFrame(acmeReader) as unknown as { value: { tenant: string; count: number } };
    expect(acmeUpdated.value.count).toBe(1);

    // 3. Global invalidation (NO partition) from front worker reaches BOTH `acme` and `globex` DOs!
    const activeBoth = (await (await fetch(new URL('/active-hosts', origin))).json() as { hosts: string[] }).hosts;
    expect(activeBoth.some((h) => h.startsWith('p:acme:'))).toBe(true);
    expect(activeBoth.some((h) => h.startsWith('p:globex:'))).toBe(true);

    const globalRes = await fetch(new URL('/global-webhook', origin), { method: 'POST' });
    expect(globalRes.status).toBe(204);
    const acmeGlobal = await nextFrame(acmeReader) as unknown as { value: { tenant: string; count: number } };
    const globexGlobal = await nextFrame(globexReader) as unknown as { value: { tenant: string; count: number } };
    expect(acmeGlobal.value.count).toBe(101);
    expect(globexGlobal.value.count).toBe(100);

    // 3b. Closing `globex`'s stream unregisters its DO host from the coordinator so global
    // invalidations stop contacting departed partitions.
    await globexReader.cancel();
    const waitUnregistered = async (predicate: (hosts: string[]) => boolean) => {
      const deadline = Date.now() + 3000;
      let latest: string[] = [];
      while (Date.now() < deadline) {
        latest = (await (await fetch(new URL('/active-hosts', origin))).json() as { hosts: string[] }).hosts;
        if (predicate(latest)) return latest;
        await new Promise((r) => setTimeout(r, 30));
      }
      return latest;
    };
    const afterGlobexClosed = await waitUnregistered((hosts) => !hosts.some((h) => h.startsWith('p:globex:')));
    expect(afterGlobexClosed.some((h) => h.startsWith('p:globex:'))).toBe(false);
    expect(afterGlobexClosed.some((h) => h.startsWith('p:acme:'))).toBe(true);

    // 3c. A `/_aw/live` session with tenant specified ONLY in the read URL (`?tenant=acme`, none on `/_aw/live`)
    // routes straight to `acme`'s partitioned DO (not the default `application` host), while a mixed-tenant
    // `/_aw/live` session emits `fallback` so each tenant falls back to its own partitioned DO.
    const acmeOnlySession = await fetch(new URL('/_aw/live', origin), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-aw-multiplex': '1', origin: origin.origin },
      body: JSON.stringify({
        version: 1,
        revision: 1,
        subscribe: [{ id: 'q1', url: '/_fn/counter/count?tenant=acme', page: false }],
        unsubscribe: [],
      }),
    });
    expect(acmeOnlySession.status).toBe(200);
    const acmeSessionReader = acmeOnlySession.body!.getReader();
    const acmeSessionFrame = await nextFrame(acmeSessionReader) as unknown as { value: { tenant: string; doId: string } };
    expect(acmeSessionFrame.value.tenant).toBe('acme');
    // Must land on a partitioned `p:acme:*` DO, NOT the unpartitioned default DO.
    const defaultResp = await fetch(new URL('/_fn/counter/count', origin), { headers: { 'x-aw-stream': 'live' } });
    const defaultReader = defaultResp.body!.getReader();
    const defaultFrame = await nextFrame(defaultReader) as unknown as { value: { doId: string } };
    await defaultReader.cancel();
    expect(acmeSessionFrame.value.doId).not.toBe(defaultFrame.value.doId);
    await acmeSessionReader.cancel();

    const mixedSession = await fetch(new URL('/_aw/live', origin), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-aw-multiplex': '1', origin: origin.origin },
      body: JSON.stringify({
        version: 1,
        revision: 1,
        subscribe: [
          { id: 'q1', url: '/_fn/counter/count?tenant=acme', page: false },
          { id: 'q2', url: '/_fn/counter/count?tenant=globex', page: false },
        ],
        unsubscribe: [],
      }),
    });
    expect(mixedSession.status).toBe(200);
    const mixedReader = mixedSession.body!.getReader();
    let mixedText = '';
    for (let i = 0; i < 6 && !(mixedText.includes('"sub":"q1"') && mixedText.includes('"sub":"q2"')); i++) {
      const chunk = await mixedReader.read();
      if (chunk.done) break;
      mixedText += decoder.decode(chunk.value, { stream: true });
    }
    await mixedReader.cancel();
    expect(mixedText).toContain('event: fallback');
    expect(mixedText).toContain('"sub":"q1"');
    expect(mixedText).toContain('"sub":"q2"');

    // 4. Hibernatable WebSocket `/_aw/live` works end-to-end in real workerd (including auto-response ping/pong!).
    const wsUrl = new URL('/_aw/live?tenant=acme', origin);
    wsUrl.protocol = 'ws:';
    const ws = new WebSocket(wsUrl, { headers: { origin: origin.origin, 'x-tenant': 'acme' } });
    cleanups.push(() => { try { ws.close(); } catch {} });
    const received: Array<{ event: string; data?: Record<string, unknown> }> = [];
    const waitEvent = (predicate: (msg: { event: string; data?: Record<string, unknown> }) => boolean) =>
      new Promise<{ event: string; data?: Record<string, unknown> }>((resolve, reject) => {
        const existing = received.find(predicate);
        if (existing) { resolve(existing); return; }
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for WS event; got: ${JSON.stringify(received)}`)), 5000);
        const onMsg = (raw: WebSocket.RawData) => {
          const parsed = JSON.parse(String(raw)) as { event: string; data?: Record<string, unknown> };
          if (predicate(parsed)) {
            clearTimeout(timer);
            ws.off('message', onMsg);
            resolve(parsed);
          }
        };
        ws.on('message', onMsg);
      });
    ws.on('message', (raw) => {
      received.push(JSON.parse(String(raw)) as { event: string; data?: Record<string, unknown> });
    });

    const sessionMsg = await waitEvent((m) => m.event === 'session');
    expect(sessionMsg.data?.clientPing).toBe(true);

    // Edge auto-response handles ping -> pong without waking DO state.
    ws.send('{"event":"ping"}');
    await waitEvent((m) => m.event === 'pong');

    // Subscribe over WS control message and receive initial + mutated live values.
    ws.send(JSON.stringify({
      version: 1,
      revision: 1,
      subscribe: [{ id: 'q1', url: '/_fn/counter/count', page: false }],
      unsubscribe: [],
    }));
    const wsInitial = await waitEvent((m) => m.event === 'value' && (m.data?.value as { count?: number })?.count === 101);
    expect((wsInitial.data?.value as { tenant: string }).tenant).toBe('acme');

    expect((await fetch(new URL('/_fn/counter/add', origin), {
      method: 'POST',
      headers: { origin: origin.origin, 'x-tenant': 'acme' },
    })).status).toBe(200);
    // Live patch encoder sends a compact JSON Patch frame over the hibernatable WebSocket.
    const wsPatch = await waitEvent((m) =>
      (m.event === 'patch' && Array.isArray(m.data?.patch)
        && (m.data.patch as Array<{ path?: string; value?: unknown }>).some((op) => op.path === '/count' && op.value === 102))
      || (m.event === 'value' && (m.data?.value as { count?: number })?.count === 102));
    expect(wsPatch.event).toBe('patch');

    // Closing all remaining streams + WebSocket unregisters all partitioned hosts cleanly.
    await acmeReader.cancel();
    ws.close();
    const afterAllClosed = await waitUnregistered((hosts) => hosts.length === 0);
    expect(afterAllClosed).toEqual([]);
  }, 60_000);
});
