/**
 * Requests per second over real connections: Auwla's routes and server functions, the host a build
 * writes around them, and the same work in Bun alone, Elysia and Hono (`README.md`).
 *
 *     bun run.ts                         every server and scenario
 *     bun run.ts --only=auwla,elysia     some of the servers
 *     bun run.ts --scenario=json         one scenario
 *     bun run.ts --quick                 each answer checked, and one short sample
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import type { LoadRequest, LoadResult } from './load';
import { SCENARIOS } from './work';
import { hostEntryModule } from '../../packages/compiler/src/server/delivery';

const HERE = import.meta.dirname;
const OUT = join(HERE, 'out');
const option = (name: string) => process.argv.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
const quick = process.argv.includes('--quick');
const only = option('only')?.split(',');
const wanted = option('scenario')?.split(',');
const rounds = Number(option('rounds') ?? (quick ? 1 : 3));
const seconds = Number(option('seconds') ?? (quick ? 0.5 : 3));
const connections = Number(option('connections') ?? 64);

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'host-bun.ts'), hostEntryModule('bun', '../app-bun.ts'));
writeFileSync(join(OUT, 'host-node.ts'), hostEntryModule('node', '../app-node.ts'));
// Node reads what a build bundles for it, not TypeScript.
for (const [entry, name] of [[join(OUT, 'host-node.ts'), 'host-node.js'], [join(HERE, 'serve-node.ts'), 'serve-node.js']] as const) {
  const built = await Bun.build({ entrypoints: [entry], target: 'node', format: 'esm' });
  if (!built.success) throw new AggregateError(built.logs, `${name} did not build`);
  await Bun.write(join(OUT, name), built.outputs[0]!);
}

interface Server {
  readonly name: string;
  readonly command: (port: number) => readonly string[];
  readonly functions: boolean;
}
const server = (name: string): Server => ({
  name, functions: name === 'auwla', command: () => [process.execPath, join(HERE, 'serve.ts'), name],
});
const SERVERS: readonly Server[] = [
  server('bun'),
  server('elysia'),
  server('hono'),
  server('auwla'),
  {
    name: 'auwla-host', functions: true,
    command: (port) => [process.execPath, join(OUT, 'host-bun.ts'), '--auwla-start', `--auwla-port=${port}`],
  },
  { name: 'node', functions: false, command: () => ['node', join(OUT, 'serve-node.js')] },
  {
    name: 'auwla-host-node', functions: true,
    command: (port) => ['node', join(OUT, 'host-node.js'), '--auwla-start', `--auwla-port=${port}`],
  },
].filter((entry) => only === undefined || only.includes(entry.name));

/** One core for the server and another for the load, where the system can say so (Linux). */
const pinned = process.platform === 'linux' && cpus().length > 1 && Bun.which('taskset') !== null;
const onCore = (core: number, command: readonly string[]) => (pinned ? ['taskset', '-c', String(core), ...command] : [...command]);

async function started(entry: Server, port: number) {
  const process_ = Bun.spawn(onCore(0, entry.command(port)), {
    cwd: HERE, stdout: 'ignore', stderr: 'inherit',
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port) },
  });
  for (let attempt = 0; attempt < 200; attempt++) {
    const answer = await fetch(`http://127.0.0.1:${port}/text`).catch(() => undefined);
    if (answer?.ok) return process_;
    await Bun.sleep(25);
  }
  process_.kill();
  throw new Error(`${entry.name} did not start`);
}

/** The answer is the one every server must give, before anything is timed. */
async function check(entry: Server, port: number, request: LoadRequest, expected: string): Promise<void> {
  const response = await fetch(`http://127.0.0.1:${port}${request.path}`, {
    method: request.method,
    headers: { ...(request.body === undefined ? {} : { 'content-type': 'application/json' }), ...request.headers },
    ...(request.body === undefined ? {} : { body: request.body }),
  });
  const body = await response.text();
  if (response.status !== 200 || body !== expected) {
    throw new Error(`${entry.name} ${request.method} ${request.path} answered ${response.status} ${body}, not ${expected}`);
  }
}

async function load(port: number, request: LoadRequest): Promise<LoadResult> {
  const settings = JSON.stringify({ port, connections, seconds, warmup: quick ? 0.2 : 1, request });
  const child = Bun.spawn(onCore(1, [process.execPath, join(HERE, 'load.ts'), settings]), { stdout: 'pipe', stderr: 'inherit' });
  const result = JSON.parse(await new Response(child.stdout).text()) as LoadResult;
  if (result.failures > 0) throw new Error(`${result.failures} requests failed: ${request.method} ${request.path}`);
  return result;
}

interface Row { readonly scenario: string; readonly server: string; readonly samples: LoadResult[] }
const rows = new Map<string, Row>();
let port = 4100;
for (let round = 0; round < rounds; round++) {
  // Alternate the order, so that a machine that slows down does not favour the first.
  for (const entry of round % 2 === 0 ? SERVERS : [...SERVERS].reverse()) {
    const own = ++port;
    const running = await started(entry, own);
    try {
      for (const scenario of SCENARIOS) {
        if (wanted !== undefined && !wanted.includes(scenario.name)) continue;
        const requests: [string, LoadRequest][] = scenario.request === undefined ? [] : [[entry.name, scenario.request]];
        if (entry.functions && scenario.asFunction !== undefined) requests.push([`${entry.name} function`, scenario.asFunction]);
        for (const [name, request] of requests) {
          await check(entry, own, request, scenario.expected);
          const key = `${scenario.name}|${name}`;
          const row = rows.get(key) ?? { scenario: scenario.name, server: name, samples: [] };
          row.samples.push(await load(own, request));
          rows.set(key, row);
        }
      }
    } finally {
      running.kill('SIGKILL');
      await running.exited;
    }
  }
}

const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const names = [...new Set([...rows.values()].map((row) => row.server))];
const scenarios = SCENARIOS.map((scenario) => scenario.name).filter((name) => [...rows.values()].some((row) => row.scenario === name));
const table = (title: string, cell: (row: Row) => string) => {
  console.log(`\n${title}\n\n| | ${scenarios.join(' | ')} |\n|---|${scenarios.map(() => '---:').join('|')}|`);
  for (const name of names) {
    console.log(`| ${name} | ${scenarios.map((scenario) => {
      const row = rows.get(`${scenario}|${name}`);
      return row === undefined ? '-' : cell(row);
    }).join(' | ')} |`);
  }
};
table('Requests per second (median)', (row) => median(row.samples.map((sample) => sample.requestsPerSecond)).toLocaleString('en-US'));
table('p99 latency, ms (median)', (row) => median(row.samples.map((sample) => sample.p99)).toFixed(2));
const busiest = Math.max(...[...rows.values()].flatMap((row) => row.samples.map((sample) => sample.loadBusy)));
console.log(`\nBun ${Bun.version}, ${cpus()[0]?.model}, ${connections} connections, ${rounds} × ${seconds} s${pinned ? ', server and load on a core each' : ''}.`);
console.log(`The load used at most ${Math.round(busiest * 100)}% of its core${busiest > 0.95 ? ': the fastest servers are held back by it' : ''}.`);
writeFileSync(join(OUT, 'results.json'), JSON.stringify([...rows.values()], null, 2));
process.exit(0);
