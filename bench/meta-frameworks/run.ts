/**
 * Requests per second and memory of Auwla and other meta-frameworks: API routes and server functions,
 * each app a production build, on Node and on Bun (`README.md`).
 *
 *     bun run.ts                          install, build and time everything
 *     bun run.ts --only=auwla,nuxt        some of the frameworks
 *     bun run.ts --runtime=node           one runtime
 *     bun run.ts --quick                  each answer checked, and one short sample
 *     bun run.ts --no-build               the builds that are there already
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import type { LoadRequest, LoadResult } from '../server/load';
import { APPS, type App, type Runtime } from './apps';
import { callsOf, closeBrowser, movedTo, openBrowser, CALLS, type Call } from './calls';
import { watchMemory, type MemoryResult } from './memory';

const HERE = import.meta.dirname;
const OUT = join(HERE, 'out');
const option = (name: string) => process.argv.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
const quick = process.argv.includes('--quick');
const only = option('only')?.split(',');
const runtimes = (['node', 'bun'] as const).filter((runtime) => option('runtime') === undefined || option('runtime') === runtime);
const rounds = Number(option('rounds') ?? (quick ? 1 : 3));
const seconds = Number(option('seconds') ?? (quick ? 0.5 : 2));
const warmup = Number(option('warmup') ?? (quick ? 0.5 : 10));
const connections = Number(option('connections') ?? 64);

const apps = APPS.filter((app) => only === undefined || only.includes(app.name));
if (apps.length === 0) throw new Error(`--only takes ${APPS.map((app) => app.name).join(', ')}`);

interface Scenario {
  readonly name: string;
  readonly expected: string;
  readonly request: LoadRequest;
}

const ROUTES: readonly Scenario[] = [
  {
    name: 'json',
    expected: JSON.stringify({ ok: true, name: 'bench', tags: ['a', 'b', 'c'], nested: { count: 3 } }),
    request: { method: 'GET', path: '/api/json' },
  },
  {
    name: 'param',
    expected: JSON.stringify({ id: '42', name: 'User 42', admin: false }),
    request: { method: 'GET', path: '/api/users/42' },
  },
  {
    name: 'validated write',
    expected: JSON.stringify({ id: 1, text: 'Buy milk' }),
    request: { method: 'POST', path: '/api/notes', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: ' Buy milk ' }) },
  },
];
/** A server function's answer is in its framework's format: what it holds is looked for. */
const HOLDS: Readonly<Record<Call, string>> = { read: 'User 42', write: 'Buy milk' };
const functionName = (call: Call) => `function ${call}`;
const COLUMNS = [...ROUTES.map((route) => route.name), ...CALLS.map(functionName)];

const folderOf = (app: App) => join(HERE, 'apps', app.name);

async function run(command: readonly string[], cwd: string, env: Readonly<Record<string, string>> = {}): Promise<void> {
  const child = Bun.spawn([...command], {
    cwd, stdout: 'pipe', stderr: 'pipe',
    env: { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', NUXT_TELEMETRY_DISABLED: '1', ...env },
  });
  const [out, error] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (await child.exited !== 0) throw new Error(`${command.join(' ')} failed in ${cwd}\n${out}\n${error}`);
}

async function build(app: App): Promise<void> {
  const folder = folderOf(app);
  const work = join(folder, app.work);
  mkdirSync(dirname(work), { recursive: true });
  copyFileSync(join(HERE, 'work.ts'), work);
  // Auwla's packages are this repository's own, built already (`README.md`).
  if (app.package !== undefined) await run([process.execPath, 'install', '--frozen-lockfile'], folder, { NODE_ENV: 'development' });

  for (const runtime of app.output === undefined ? runtimes.slice(0, 1) : runtimes) {
    console.log(`building ${app.name}${app.output === undefined ? '' : ` for ${runtime}`}`);
    await run(['node', ...app.build], folder, app.buildEnv?.(runtime));
    if (app.output === undefined) continue;
    const kept = join(folder, 'out', runtime);
    rmSync(kept, { recursive: true, force: true });
    mkdirSync(join(folder, 'out'), { recursive: true });
    renameSync(join(folder, app.output), kept);
  }
}

/** One core for the server and another for the load, where the system can say so (Linux). */
const pinned = process.platform === 'linux' && cpus().length > 1 && Bun.which('taskset') !== null;
const onCore = (core: number, command: readonly string[]) => (pinned ? ['taskset', '-c', String(core), ...command] : [...command]);

let lastPort = Number(option('port') ?? 4300);

interface Running { readonly origin: string; readonly port: number; readonly pid: number; stop(): Promise<void> }

async function start(app: App, runtime: Runtime): Promise<Running> {
  const port = ++lastPort;
  const origin = `http://127.0.0.1:${port}`;
  const cwd = app.output === undefined ? folderOf(app) : join(folderOf(app), 'out', runtime);
  if (!existsSync(cwd)) throw new Error(`${app.name} isn't built for ${runtime}: run without --no-build`);
  // `--bun`: a command that says it is for Node runs on Bun all the same.
  const command = runtime === 'node' ? ['node', ...app.start] : [process.execPath, '--bun', ...app.start];
  const child = Bun.spawn(onCore(0, command), {
    cwd, stdout: 'ignore', stderr: 'inherit',
    env: { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', PORT: String(port), HOST: '127.0.0.1', ORIGIN: origin },
  });
  const stop = async () => {
    child.kill('SIGKILL');
    await child.exited;
  };
  for (let attempt = 0; attempt < 300; attempt++) {
    const answer = await fetch(`${origin}/api/json`).catch(() => undefined);
    if (answer?.ok) return { origin, port, pid: child.pid, stop };
    if (child.exitCode !== null) break;
    await Bun.sleep(100);
  }
  await stop();
  throw new Error(`${app.name} did not start on ${runtime}`);
}

/** The answer every app must give, before anything is timed. */
async function check(what: string, origin: string, request: LoadRequest, matches: (body: string) => boolean): Promise<void> {
  const response = await fetch(origin + request.path, { method: request.method, headers: request.headers, body: request.body });
  const body = await response.text();
  if (response.status !== 200 || !matches(body)) throw new Error(`${what} answered ${response.status} ${body.slice(0, 500)}`);
}

async function load(port: number, request: LoadRequest): Promise<LoadResult> {
  const settings = JSON.stringify({ port, connections, seconds, warmup, request });
  const child = Bun.spawn(onCore(1, [process.execPath, join(HERE, '../server/load.ts'), settings]), { stdout: 'pipe', stderr: 'inherit' });
  const result = JSON.parse(await new Response(child.stdout).text()) as LoadResult;
  if (result.failures > 0) throw new Error(`${result.failures} requests failed: ${request.method} ${request.path}`);
  return result;
}

const samples = new Map<string, LoadResult[]>();
/** One for each round, by `runtime|app`. */
const memory = new Map<string, MemoryResult[]>();
const keyOf = (runtime: Runtime, app: App, column: string) => `${runtime}|${app.name}|${column}`;

async function measure(app: App, runtime: Runtime, calls: Readonly<Record<Call, LoadRequest>> | undefined, from: string): Promise<void> {
  const server = await start(app, runtime);
  const watch = watchMemory(server.pid);
  try {
    const time = async (column: string, request: LoadRequest) => {
      const key = keyOf(runtime, app, column);
      watch.during(column);
      samples.set(key, [...samples.get(key) ?? [], await load(server.port, request)]);
    };
    for (const { name, request, expected } of ROUTES) {
      await check(`${app.name} ${name}`, server.origin, request, (body) => body === expected);
      await time(name, request);
    }
    for (const call of calls === undefined ? [] : CALLS) {
      const request = movedTo(calls![call], from, server.origin);
      await check(`${app.name} ${functionName(call)}`, server.origin, request, (body) => body.includes(HOLDS[call]));
      await time(functionName(call), request);
    }
    const held = await watch.finish();
    const key = `${runtime}|${app.name}`;
    if (held !== undefined) memory.set(key, [...memory.get(key) ?? [], held]);
  } finally {
    watch.stop();
    await server.stop();
  }
}

mkdirSync(OUT, { recursive: true });
if (!process.argv.includes('--no-build')) for (const app of apps) await build(app);

// What each page sends, for each build: a function's id can differ between them.
const browser = await openBrowser();
const recorded = new Map<string, { readonly from: string; readonly calls: Record<Call, LoadRequest> }>();
for (const runtime of runtimes) {
  for (const app of apps.filter((entry) => entry.functions)) {
    const server = await start(app, runtime);
    try {
      recorded.set(`${runtime}|${app.name}`, { from: server.origin, calls: await callsOf(browser, app.name, server.origin) });
    } finally {
      await server.stop();
    }
  }
}
await closeBrowser(browser);

for (let round = 0; round < rounds; round++) {
  console.log(`round ${round + 1} of ${rounds}`);
  for (const runtime of runtimes) {
    // Alternate the order, so that a machine that slows down does not favour the first.
    for (const app of round % 2 === 0 ? apps : [...apps].reverse()) {
      const { calls, from = '' } = recorded.get(`${runtime}|${app.name}`) ?? {};
      await measure(app, runtime, calls, from);
    }
  }
}

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)]!;
const versionOf = (app: App) => app.package === undefined
  ? 'this repository'
  : (JSON.parse(readFileSync(join(folderOf(app), 'node_modules', app.package, 'package.json'), 'utf8')) as { version: string }).version;
const nodeVersion = Bun.spawnSync(['node', '--version']).stdout.toString().trim();

const lines: string[] = [];
for (const runtime of runtimes) {
  const title = runtime === 'node' ? `Node ${nodeVersion.slice(1)}` : `Bun ${Bun.version}`;
  lines.push('', `${title}, requests per second (median)`, '');
  lines.push(`| | ${COLUMNS.join(' | ')} |`, `|---|${COLUMNS.map(() => '---:').join('|')}|`);
  for (const app of apps) {
    const cells = COLUMNS.map((column) => {
      const results = samples.get(keyOf(runtime, app, column));
      return results === undefined ? '-' : median(results.map((result) => result.requestsPerSecond)).toLocaleString('en-US');
    });
    lines.push(`| ${app.name} ${versionOf(app)} | ${cells.join(' | ')} |`);
  }
  if (memory.size === 0) continue;
  lines.push('', `${title}, memory in MB (median; the peak is the highest of any round)`, '');
  lines.push('| | idle | under load | peak | peaked during | 5 s after |', '|---|---:|---:|---:|---|---:|');
  for (const app of apps) {
    const held = memory.get(`${runtime}|${app.name}`)!;
    const highest = held.reduce((most, round) => (round.peak > most.peak ? round : most));
    const of = (field: 'idle' | 'loaded' | 'after') => Math.round(median(held.map((round) => round[field])));
    lines.push(`| ${app.name} | ${of('idle')} | ${of('loaded')} | ${Math.round(highest.peak)} | ${highest.peakDuring} | ${of('after')} |`);
  }
}
const busiest = Math.max(...[...samples.values()].flat().map((result) => result.loadBusy));
lines.push('', `${cpus()[0]?.model}, ${connections} connections, ${rounds} × ${seconds} s after ${warmup} s of warm-up${pinned ? ', server and load on a core each' : ''}.`);
lines.push(`The load used at most ${Math.round(busiest * 100)}% of its core${busiest > 0.95 ? ': the fastest servers are held back by it' : ''}.`);
console.log(lines.join('\n'));
writeFileSync(join(OUT, 'results.md'), `${lines.join('\n').trim()}\n`);
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ requests: Object.fromEntries(samples), memory: Object.fromEntries(memory) }, null, 2));
process.exit(0);
