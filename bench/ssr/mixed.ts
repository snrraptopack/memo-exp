/**
 * Pages of six shapes under load, in turn on every connection (`wiki/compiler/server-html.md`, "Under load"): what a
 * server that renders one page over and over does not show. Each kind of work a second look at a page
 * can repeat is among them: a slow request beside a list, requests that follow one another, one edited
 * row, keys that repeat, cards with state.
 *
 *   bun run bench:ssr:mixed                      # views and text, Bun and Node, 1 to 128 connections
 *   bun run bench:ssr:mixed --quick              # one short round of each, to check it works
 *   bun run bench:ssr:mixed --connections=8,32 --runtime=node
 *
 * The server runs on one core and the load on another. Views are built and rendered as before
 * (`text: false`); text is a build that holds that program alone (`wholePages`). The gate is that both
 * give the same page for every shape, less comments.
 */
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const outDir = join(import.meta.dirname, 'dist', 'mixed');
const args = process.argv.slice(2);
const option = (name: string) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

const APP = `
  import { $fetch, $track } from '@auwla/data';

  function Badge({ text }) { return <b class="badge">{text}</b>; }
  function Price({ value }) { const shown = '$' + value.toFixed(2); return <span>{shown}</span>; }
  function Card({ item }) {
    let open = false;
    return <section class={open ? 'open' : 'shut'}><h2>{item.name}</h2><Price value={item.price} />
      <Badge text={item.tag} /><button onClick={() => { open = !open; }}>more</button>{open ? <p>Details</p> : null}</section>;
  }
  const items = Array.from({ length: 60 }, (_, id) => ({ id, name: 'Item ' + id, price: (id * 37) % 100, tag: id % 2 ? 'new' : 'sale' }));

  /** Cards with state, and no request. */
  export function Cards() { return <main>{items.map((item) => <Card key={item.id} item={item} />)}</main>; }

  /** A list that is there at once, beside a request that takes long. */
  function Weather() { const weather = $fetch('/slow'); return <aside>{weather.name}</aside>; }
  export function Beside() {
    const list = $fetch('/list');
    let query = '';
    const shown = list.rows.filter((row) => row.name.includes(query));
    return <main><input value={query} onInput={(event) => { query = event.target.value; }} />
      <ul>{shown.map((row) => <li key={row.id}><a href={'/rows/' + row.id}>{row.name}</a> {row.score}</li>)}</ul><Weather /></main>;
  }

  /** Each request needs the answer of the one before. */
  function City({ of }) { const city = $fetch('/city/' + of); return <em>{city.name}</em>; }
  function Team({ of }) { const team = $fetch('/team/' + of); return <section><h2>{team.name}</h2><City of={team.city} /></section>; }
  export function Chain() { const user = $fetch('/user'); return <main><h1>{user.name}</h1><Team of={user.team} /></main>; }

  /** One row of a list is another once a second request has come. */
  export function Edited() {
    const list = $fetch('/list');
    const edit = $fetch('/edit');
    const waits = $track(edit).pending;
    const rows = waits ? list.rows : list.rows.map((row) => row.id === edit.id ? { ...row, name: edit.name } : row);
    return <main><p>{waits ? 'waiting' : 'edited'}</p><ul>{rows.map((row) => <li key={row.id}>{row.name}{row.score > 90 && <strong>{row.score}</strong>}</li>)}</ul></main>;
  }

  /** Rows whose keys repeat, in another order once data came. */
  export function Repeated() {
    const order = $fetch('/order');
    const last = $track(order).pending;
    const rows = last ? items : [...items].reverse();
    return <main><ul>{rows.map((row) => <li key={row.id % 5}><Price value={row.price} />{row.name}</li>)}</ul><p>{order.name}</p></main>;
  }

  /** Mostly constant markup. */
  export function Article() {
    const title = 'How a page is written';
    return <article><h1>{title}</h1>${'<p>A paragraph of an article, long enough to be a line or two of text.</p>'.repeat(12)}</article>;
  }`;
const SHAPES = ['Cards', 'Beside', 'Chain', 'Edited', 'Repeated', 'Article'] as const;

/** What a request of a page answers, and after how many milliseconds. */
const ROWS = Array.from({ length: 100 }, (_, id) => ({ id, name: `Row ${id} & more`, score: (id * 37) % 100 }));
const ANSWERS: readonly (readonly [path: string, after: number, body: string])[] = [
  ['/list', 1, JSON.stringify({ rows: ROWS })],
  ['/slow', 20, JSON.stringify({ name: 'Rain' })],
  ['/user', 1, JSON.stringify({ name: 'Ada', team: 4 })],
  ['/team/4', 1, JSON.stringify({ name: 'Compilers', city: 9 })],
  ['/city/9', 1, JSON.stringify({ name: 'Tarkwa' })],
  ['/edit', 3, JSON.stringify({ id: 7, name: 'Edited' })],
  ['/order', 2, JSON.stringify({ name: 'reversed' })],
];
const answer = (async (input: RequestInfo | URL) => {
  const path = new URL(String(input instanceof Request ? input.url : input), 'http://localhost').pathname;
  const [, after, body] = ANSWERS.find(([at]) => at === path)!;
  await new Promise((resolve) => setTimeout(resolve, after));
  return new Response(body, { headers: { 'content-type': 'application/json' } });
}) as unknown as typeof fetch;

type Way = 'views' | 'text';

// ---------------------------------------------------------------------------------------------
// The server
// ---------------------------------------------------------------------------------------------

/** What the server did since `/begin`, which `/end` answers. */
interface Work {
  readonly cpuMs: number;
  /** Null where the engine does not say (Bun). */
  readonly allocated: number | null;
  readonly pauses: readonly number[] | null;
}

async function serve(way: Way, port: number): Promise<void> {
  const { render } = await import('@auwla/server');
  const app = await import(pathToFileURL(join(outDir, `${way}.js`)).href) as Record<string, Parameters<typeof render>[0]>;
  const page = async (path: string): Promise<string> => {
    const { html, scriptTag } = await render(app[path.slice(1)]!, { mode: 'resolve', markers: true, text: way === 'text', fetch: answer, timeout: 5000 });
    return `<!doctype html><title>mixed</title><div id="root">${html}</div>${scriptTag}`;
  };
  const measure = await meter();
  const respond = async (path: string): Promise<string> => {
    if (path === '/begin') { measure.begin(); return ''; }
    if (path === '/end') return JSON.stringify(measure.end());
    return page(path);
  };
  if (process.versions.bun !== undefined) {
    Bun.serve({ port, hostname: '127.0.0.1', async fetch(request) { return new Response(await respond(new URL(request.url).pathname), { headers: { 'content-type': 'text/html' } }); } });
    return;
  }
  createServer((request, response) => {
    void respond(request.url!).then((body) => {
      response.writeHead(200, { 'content-type': 'text/html', 'content-length': Buffer.byteLength(body) });
      response.end(body);
    }, (error: unknown) => { response.writeHead(500); response.end(String(error)); });
  }).listen(port, '127.0.0.1');
}

async function meter(): Promise<{ begin(): void; end(): Work }> {
  let cpu = process.cpuUsage();
  const cpuMs = () => { const { user, system } = process.cpuUsage(cpu); return (user + system) / 1000; };
  if (process.versions.bun !== undefined) {
    return { begin() { cpu = process.cpuUsage(); }, end: () => ({ cpuMs: cpuMs(), allocated: null, pauses: null }) };
  }
  const v8 = await import('node:v8');
  let profiler = new v8.GCProfiler();
  let used = 0;
  return {
    begin() {
      profiler = new v8.GCProfiler();
      profiler.start();
      used = process.memoryUsage().heapUsed;
      cpu = process.cpuUsage();
    },
    end() {
      const spent = cpuMs();
      const now = process.memoryUsage().heapUsed;
      // What the heap grew by between one collection's end and the next one's start was allocated.
      let allocated = 0;
      const pauses: number[] = [];
      for (const { cost, beforeGC, afterGC } of profiler.stop()?.statistics ?? []) {
        allocated += Math.max(0, beforeGC.heapStatistics.usedHeapSize - used);
        used = afterGC.heapStatistics.usedHeapSize;
        pauses.push(cost / 1000);
      }
      return { cpuMs: spent, allocated: allocated + Math.max(0, now - used), pauses };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The load
// ---------------------------------------------------------------------------------------------

interface Measured {
  readonly perSecond: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly cpu: number;
  readonly allocated: number | null;
  readonly pause: number | null;
  readonly longest: number | null;
  readonly sent: number;
}

/** A connection of its own, open before the load is, so that asking what the server did waits for one turn only. */
async function control(port: number): Promise<(path: string) => Promise<string>> {
  const { answerLength, requestBytes } = await import('../server/load');
  let pending = Buffer.alloc(0);
  let answered = (_body: string): void => {};
  const socket = await Bun.connect({
    hostname: '127.0.0.1', port,
    socket: {
      data(_socket, chunk) {
        pending = Buffer.concat([pending, chunk]);
        if (answerLength(pending) === 0) return;
        const body = pending.toString('utf8', pending.indexOf('\r\n\r\n') + 4);
        pending = Buffer.alloc(0);
        answered(body);
      },
    },
  });
  return (path) => new Promise((resolve) => {
    answered = resolve;
    socket.write(requestBytes({ method: 'GET', path }, port));
  });
}

/** Every connection asks for the shapes in turn, each starting at another one. */
async function load(port: number, connections: number, seconds: number, warmup: number): Promise<Measured> {
  const { answerLength, requestBytes } = await import('../server/load');
  const requests = SHAPES.map((shape) => requestBytes({ method: 'GET', path: `/${shape}`, headers: { accept: 'text/html' } }, port));
  const took: number[] = [];
  let bytes = 0;
  let measuring = false;
  let stopping = false;
  let failed: string | null = null;
  const ask = await control(port);
  interface Connection { at: number; sent: number; pending: Buffer | null; answered: boolean }
  const sockets = await Promise.all(Array.from({ length: connections }, (_, index) => Bun.connect<Connection>({
    hostname: '127.0.0.1', port, data: { at: index % SHAPES.length, sent: 0, pending: null, answered: false },
    socket: {
      data(socket, chunk) {
        const { data } = socket;
        const received = data.pending === null ? chunk : Buffer.concat([data.pending, chunk]);
        const length = answerLength(received);
        if (length === 0) { data.pending = Buffer.from(received); return; }
        data.pending = null;
        data.answered = true;
        const now = performance.now();
        if (received[9] !== 50) failed = received.toString('utf8', 0, 400);
        if (measuring) { took.push(now - data.sent); bytes += length; }
        if (stopping) return;
        data.at = (data.at + 1) % SHAPES.length;
        data.sent = performance.now();
        socket.write(requests[data.at]!);
      },
      error(_socket, error) { failed = String(error); },
    },
  })));
  for (const socket of sockets) { socket.data.sent = performance.now(); socket.write(requests[socket.data.at]!); }
  await Bun.sleep(warmup * 1000);
  // Node takes new connections slowly while those it has keep it busy: with 128, some wait seconds
  // for their first answer. That is the load starting, not a page.
  while (sockets.some((socket) => !socket.data.answered)) await Bun.sleep(20);
  await ask('/begin');
  const started = performance.now();
  measuring = true;
  await Bun.sleep(seconds * 1000);
  measuring = false;
  const elapsed = (performance.now() - started) / 1000;
  const work = JSON.parse(await ask('/end')) as Work;
  stopping = true;
  for (const socket of sockets) socket.end();
  if (failed !== null) throw new Error(`bench: a page failed: ${failed}`);
  took.sort((left, right) => left - right);
  const at = (share: number) => took[Math.min(took.length - 1, Math.floor(took.length * share))]!;
  const { pauses } = work;
  return {
    perSecond: took.length / elapsed, p50: at(0.5), p95: at(0.95), p99: at(0.99), cpu: work.cpuMs * 1000 / took.length,
    allocated: work.allocated === null ? null : work.allocated / took.length / 1024,
    pause: pauses === null ? null : pauses.reduce((sum, pause) => sum + pause, 0) / elapsed,
    longest: pauses === null ? null : Math.max(0, ...pauses),
    sent: bytes / took.length / 1024,
  };
}

async function build(): Promise<void> {
  const { compileModules } = await import('@auwla/compiler');
  mkdirSync(outDir, { recursive: true });
  for (const way of ['views', 'text'] as const) {
    const output = compileModules({ './App.tsx': APP }, {
      entries: ['./App.tsx'], routedEnvironment: 'server', runtimePath: '@auwla/runtime', resolveImport: () => false, wholePages: way === 'text',
    });
    writeFileSync(join(outDir, `${way}.js`), output['./App.tsx']!);
  }
}

const shown = (html: string) => html.replace(/<!--[\s\S]*?-->|<script[\s\S]*?<\/script>/g, '');

async function main(): Promise<void> {
  const quick = args.includes('--quick');
  const counts = (option('connections') ?? '1,8,32,128').split(',').map(Number);
  const runtimes = option('runtime')?.split(',') ?? ['bun', 'node'];
  const rounds = quick ? 1 : Number(option('rounds') ?? 3);
  const pinned = process.platform === 'linux' && cpus().length > 1 && Bun.which('taskset') !== null;
  await build();
  let port = 4700 + Math.floor(Math.random() * 1000);
  const pages = new Map<string, string>();
  const results = new Map<string, Measured[]>();
  for (let round = 0; round < rounds; round++) {
    for (const runtime of runtimes) {
      for (const way of ['views', 'text'] as const) {
        port++;
        const command = [runtime === 'node' ? 'node' : process.execPath, import.meta.filename, `--serve=${way}`, `--port=${port}`];
        const server = Bun.spawn(pinned ? ['taskset', '-c', '0', ...command] : command, { stdout: 'inherit', stderr: 'inherit' });
        try {
          for (let tries = 0; ; tries++) {
            try { await fetch(`http://127.0.0.1:${port}/begin`); break; } catch (error) { if (tries > 400) throw error; await Bun.sleep(25); }
          }
          for (const shape of SHAPES) {
            const html = shown(await (await fetch(`http://127.0.0.1:${port}/${shape}`)).text());
            const before = pages.get(shape);
            if (before !== undefined && before !== html) throw new Error(`bench: ${shape} differs on ${runtime} as ${way}:\n${before}\n${html}`);
            pages.set(shape, html);
          }
          for (const [index, connections] of counts.entries()) {
            const key = `${runtime}|${connections}|${way}`;
            const measured = await load(port, connections, quick ? 0.5 : 4, quick ? 0.2 : index === 0 ? 4 : 1);
            results.set(key, [...results.get(key) ?? [], measured]);
          }
        } finally {
          server.kill('SIGKILL');
          await server.exited;
        }
      }
    }
  }

  const median = (values: readonly (number | null)[]) => values.includes(null) ? null : (values as number[]).toSorted((left, right) => left - right)[values.length >> 1]!;
  const show = (value: number | null, digits: number) => value === null ? '' : value.toFixed(digits);
  console.log(`| | Connections | | Pages/s | p50 ms | p95 ms | p99 ms | CPU µs a page | Allocated kB a page | GC ms a second | Longest GC ms | Sent kB a page |`);
  console.log('|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const runtime of runtimes) for (const connections of counts) for (const way of ['views', 'text'] as const) {
    const all = results.get(`${runtime}|${connections}|${way}`)!;
    const of = (name: keyof Measured) => median(all.map((measured) => measured[name]));
    console.log(`| ${runtime} | ${connections} | ${way} | ${show(of('perSecond'), 0)} | ${show(of('p50'), 2)} | ${show(of('p95'), 2)} | ${show(of('p99'), 2)} | ${show(of('cpu'), 0)} | ${show(of('allocated'), 0)} | ${show(of('pause'), 1)} | ${show(of('longest'), 1)} | ${show(of('sent'), 1)} |`);
  }
}

const serves = option('serve');
if (serves !== undefined) await serve(serves as Way, Number(option('port')));
else await main();
