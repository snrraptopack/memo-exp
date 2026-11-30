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
});
