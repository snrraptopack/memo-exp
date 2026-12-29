/**
 * Vessel's official 100-page "Listening Room" benchmark inside `bench/meta-frameworks`,
 * comparing Auwla (Node & Bun) against Vessel's verbatim Vessel and Next.js fixtures:
 *
 *     bun listening-room.ts                             build & measure (auwla, vessel on Linux/macOS, nextjs)
 *     bun listening-room.ts --only=auwla,vessel         selected frameworks
 *     bun listening-room.ts --runtime=node              one runtime
 *     bun listening-room.ts --pages=100                 page count (default 100)
 *     bun listening-room.ts --quick                     verify all 100 pages + short sample
 *     bun listening-room.ts --no-build                  reuse existing builds
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { Agent, request as httpRequest } from 'node:http';
import { cpus } from 'node:os';
import { join } from 'node:path';
import type { Runtime } from './apps';
import { watchMemory, type MemoryResult } from './memory';
import { median, nextPort, pinned, QUIET, run } from './servers';
import {
  generateAuwla,
  generateNext,
  generateVessel,
  SHARED_POSTER_SVG,
  SHARED_WAVE_SVG,
  validateListeningRoomHTML,
} from './listening-room/fixture';

type FrameworkId = 'auwla' | 'vessel' | 'nextjs';
type WorkloadTag = 'ssr32' | 'ssr1' | 'json32' | 'svg32' | 'wave32' | 'hit32' | 'miss32' | 'vary32';

interface WorkloadConfig {
  readonly tag: WorkloadTag;
  readonly connections: number;
  readonly path: (cursor: number) => string;
  readonly kind: 'ssr' | 'json' | 'svg' | 'wave';
}

interface Sample {
  readonly reqPerSec: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly bytes: number;
}

const HERE = import.meta.dirname;
const GEN_ROOT = join(HERE, '.listening-room');
const OUT = join(HERE, 'out');
const option = (name: string) =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

const quick = process.argv.includes('--quick');
const noBuild = process.argv.includes('--no-build');
const pageCount = Number(option('pages') ?? 100);
const rounds = Number(option('rounds') ?? (quick ? 1 : 3));
const seconds = Number(option('seconds') ?? (quick ? 0.6 : 2));
const warmup = Number(option('warmup') ?? (quick ? 0.3 : 3));
const runtimeFilter = option('runtime') as Runtime | undefined;

const ALL_FRAMEWORKS: readonly FrameworkId[] = process.platform === 'win32'
  ? ['auwla', 'nextjs']
  : ['auwla', 'vessel', 'nextjs'];
const requested = option('only')?.split(',') as FrameworkId[] | undefined;
const frameworks: readonly FrameworkId[] = requested ?? ALL_FRAMEWORKS;
for (const id of frameworks) {
  if (!['auwla', 'vessel', 'nextjs'].includes(id)) {
    throw new Error(`--only accepts auwla, vessel, nextjs (got '${id}')`);
  }
}

const WORKLOADS: readonly WorkloadConfig[] = [
  { tag: 'ssr32', connections: 32, path: () => '/records/blue-hour', kind: 'ssr' },
  { tag: 'ssr1', connections: 1, path: () => '/records/blue-hour', kind: 'ssr' },
  { tag: 'json32', connections: 32, path: () => '/api/pulse', kind: 'json' },
  { tag: 'svg32', connections: 32, path: () => '/poster.svg', kind: 'svg' },
  { tag: 'wave32', connections: 32, path: () => '/wave.svg', kind: 'wave' },
  { tag: 'hit32', connections: 32, path: () => '/archive/blue-hour', kind: 'ssr' },
  { tag: 'miss32', connections: 32, path: (i) => `/archive/track-${String(i).padStart(6, '0')}`, kind: 'ssr' },
  { tag: 'vary32', connections: 32, path: (i) => `/records/track-${String(i % 1000).padStart(4, '0')}`, kind: 'ssr' },
];
const requestedWorkloads = option('workloads')?.split(',') as WorkloadTag[] | undefined;
const workloads = WORKLOADS.filter((w) => requestedWorkloads === undefined || requestedWorkloads.includes(w.tag));

function runtimesOf(id: FrameworkId): readonly Runtime[] {
  const supported: readonly Runtime[] = id === 'auwla' ? ['node', 'bun'] : ['node'];
  return runtimeFilter === undefined ? supported : supported.filter((r) => r === runtimeFilter);
}

const onCore = (core: number, command: readonly string[]) =>
  pinned ? ['taskset', '-c', String(core), ...command] : [...command];

function appDir(id: FrameworkId): string {
  return join(GEN_ROOT, id);
}

function versionOf(id: FrameworkId): string {
  if (id === 'auwla') return 'this repository';
  const pkgName = id === 'vessel' ? 'vessel-react' : 'next';
  const pkgPath = join(appDir(id), 'node_modules', pkgName, 'package.json');
  if (!existsSync(pkgPath)) return pkgName;
  return (JSON.parse(readFileSync(pkgPath, 'utf8')) as { version: string }).version;
}

async function prepareAndBuild(id: FrameworkId): Promise<void> {
  const dir = appDir(id);
  mkdirSync(dir, { recursive: true });
  if (id === 'auwla') {
    generateAuwla(dir, pageCount);
    const cli = join(HERE, '../../packages/vite/bin/auwla.js');
    for (const runtime of runtimesOf(id)) {
      console.log(`building auwla (${pageCount} pages) for ${runtime}`);
      await run(['node', cli, 'build'], dir, { BENCH_RUNTIME: runtime });
      const kept = join(dir, 'out', runtime);
      rmSync(kept, { recursive: true, force: true });
      mkdirSync(join(dir, 'out'), { recursive: true });
      renameSync(join(dir, 'dist'), kept);
    }
    return;
  }
  if (id === 'vessel') {
    generateVessel(dir, pageCount, join(HERE, 'apps/vessel'));
    await run([process.execPath, 'install', '--frozen-lockfile'], dir, { NODE_ENV: 'development' });
    console.log(`building vessel (${pageCount} pages)`);
    await run(['node', 'node_modules/vessel-react/bin/vessel.mjs', 'build'], dir);
    return;
  }
  generateNext(dir, pageCount, join(HERE, 'apps/nextjs'));
  await run([process.execPath, 'install', '--frozen-lockfile'], dir, { NODE_ENV: 'development' });
  console.log(`building nextjs (${pageCount} pages)`);
  await run(['node', 'node_modules/next/dist/bin/next', 'build'], dir);
}

interface RunningServer {
  readonly port: number;
  readonly pid: number;
  readonly origin: string;
  stop(): Promise<void>;
}

async function startServer(id: FrameworkId, runtime: Runtime): Promise<RunningServer> {
  const port = nextPort();
  const origin = `http://127.0.0.1:${port}`;
  const dir = appDir(id);
  let cwd = dir;
  let command: readonly string[];

  if (id === 'auwla') {
    cwd = join(dir, 'out', runtime);
    if (!existsSync(cwd)) throw new Error(`auwla not built for ${runtime}; run without --no-build`);
    command = runtime === 'node' ? ['node', 'server.js'] : [process.execPath, '--bun', 'server.js'];
  } else if (id === 'vessel') {
    command = ['node', 'node_modules/vessel-react/bin/vessel.mjs', 'start', '--host', '127.0.0.1', '--port', String(port)];
  } else {
    command = ['node', 'node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)];
  }

  const child = Bun.spawn(onCore(0, command), {
    cwd,
    stdout: 'ignore',
    stderr: 'inherit',
    env: { ...process.env, NODE_ENV: 'production', ...QUIET, PORT: String(port), HOST: '127.0.0.1', ORIGIN: origin },
  });

  const stop = async () => {
    child.kill('SIGTERM');
    const ended = await Promise.race([child.exited.then(() => true), Bun.sleep(3000).then(() => false)]);
    if (!ended) child.kill('SIGKILL');
    await child.exited;
  };

  for (let attempt = 0; attempt < 300; attempt++) {
    const res = await fetch(`${origin}/api/pulse`).catch(() => undefined);
    if (res?.ok) return { port, pid: child.pid, origin, stop };
    if (child.exitCode !== null) break;
    await Bun.sleep(100);
  }
  await stop();
  throw new Error(`${id} (${runtime}) did not start`);
}

function httpGet(port: number, path: string, agent: Agent): Promise<{ status: number; body: Buffer; ms: number }> {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method: 'GET', agent, headers: { accept: '*/*' } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks),
          ms: performance.now() - start,
        }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** Verify all 100 pages + /api/pulse + /poster.svg + /wave.svg + archive cache before timing. */
async function verifyOracle(label: string, port: number): Promise<void> {
  const agent = new Agent({ keepAlive: true, maxSockets: 8 });
  try {
    const home = await httpGet(port, '/', agent);
    if (home.status !== 200) throw new Error(`${label} / returned ${home.status}`);
    validateListeningRoomHTML(home.body.toString('utf8'), 'index');

    const r1 = await httpGet(port, '/records/blue-hour', agent);
    const r2 = await httpGet(port, '/records/blue-hour', agent);
    if (r1.status !== 200 || r2.status !== 200) throw new Error(`${label} /records/blue-hour failed`);
    const s1 = validateListeningRoomHTML(r1.body.toString('utf8'), 'blue-hour');
    const s2 = validateListeningRoomHTML(r2.body.toString('utf8'), 'blue-hour');
    if (s1 === s2) throw new Error(`${label} /records/blue-hour returned a cached serial`);

    const a1 = await httpGet(port, '/archive/blue-hour', agent);
    const a2 = await httpGet(port, '/archive/blue-hour', agent);
    if (a1.status !== 200 || a2.status !== 200) throw new Error(`${label} /archive/blue-hour failed`);
    const as1 = validateListeningRoomHTML(a1.body.toString('utf8'), 'blue-hour');
    const as2 = validateListeningRoomHTML(a2.body.toString('utf8'), 'blue-hour');
    if (as1 !== as2) throw new Error(`${label} /archive/blue-hour did not reuse 60s cached serial`);

    for (let i = 1; i <= pageCount - 3; i++) {
      const slug = 'r' + String(i).padStart(4, '0');
      const res = await httpGet(port, `/sets/${slug}`, agent);
      if (res.status !== 200) throw new Error(`${label} /sets/${slug} returned ${res.status}`);
      validateListeningRoomHTML(res.body.toString('utf8'), slug);
    }

    const pulse = await httpGet(port, '/api/pulse', agent);
    const data = JSON.parse(pulse.body.toString('utf8')) as { station: string; tracks: number; serial: string };
    if (pulse.status !== 200 || data.station !== 'Listening room' || data.tracks !== 12) {
      throw new Error(`${label} /api/pulse mismatch`);
    }

    const svg = await httpGet(port, '/poster.svg', agent);
    if (svg.status !== 200 || svg.body.toString('utf8').trim() !== SHARED_POSTER_SVG.trim()) {
      throw new Error(`${label} /poster.svg mismatch (status ${svg.status})`);
    }

    const wave = await httpGet(port, '/wave.svg', agent);
    if (wave.status !== 200 || wave.body.toString('utf8').trim() !== SHARED_WAVE_SVG.trim()) {
      throw new Error(`${label} /wave.svg mismatch (status ${wave.status})`);
    }
  } finally {
    agent.destroy();
  }
}

async function runWorkload(port: number, cfg: WorkloadConfig): Promise<Sample> {
  const agent = new Agent({ keepAlive: true, maxSockets: cfg.connections, maxFreeSockets: cfg.connections });
  let cursor = 0;
  const runPhase = async (durationSec: number, record: boolean) => {
    const endAt = performance.now() + durationSec * 1000;
    const latencies: number[] = [];
    let bytes = 0;
    const startAt = performance.now();
    await Promise.all(Array.from({ length: cfg.connections }, async () => {
      while (performance.now() < endAt) {
        const res = await httpGet(port, cfg.path(cursor++), agent);
        if (res.status !== 200) throw new Error(`${cfg.tag} failed with status ${res.status}`);
        if (record) {
          latencies.push(res.ms);
          bytes = res.body.byteLength;
        }
      }
    }));
    const elapsedSec = (performance.now() - startAt) / 1000;
    return { latencies, bytes, elapsedSec };
  };
  try {
    await runPhase(warmup, false);
    const { latencies, bytes, elapsedSec } = await runPhase(seconds, true);
    latencies.sort((a, b) => a - b);
    const pct = (p: number) => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))] ?? 0;
    return {
      reqPerSec: Math.round(latencies.length / elapsedSec),
      p50Ms: Number(pct(0.5).toFixed(2)),
      p95Ms: Number(pct(0.95).toFixed(2)),
      p99Ms: Number(pct(0.99).toFixed(2)),
      bytes,
    };
  } finally {
    agent.destroy();
  }
}

mkdirSync(OUT, { recursive: true });
if (!noBuild) {
  for (const id of frameworks) {
    if (runtimesOf(id).length === 0) continue;
    await prepareAndBuild(id);
  }
}

interface Entry {
  readonly id: FrameworkId;
  readonly runtime: Runtime;
  readonly label: string;
}

const entries: Entry[] = frameworks.flatMap((id) =>
  runtimesOf(id).map((runtime) => ({ id, runtime, label: `${id} (${runtime})` })),
);
if (entries.length === 0) throw new Error('No matching framework/runtime pairs to run');

const results = new Map<string, Sample[]>();
const memory = new Map<string, MemoryResult[]>();

for (let round = 0; round < rounds; round++) {
  const ordered = round % 2 === 0 ? entries : [...entries].reverse();
  for (const entry of ordered) {
    const server = await startServer(entry.id, entry.runtime);
    const watch = watchMemory(server.pid);
    try {
      if (round === 0) {
        await verifyOracle(entry.label, server.port);
        console.log(`✓ ${entry.label}: verified all ${pageCount} pages + /api/pulse + /poster.svg + /wave.svg`);
      }
      for (const cfg of workloads) {
        watch.during(cfg.tag);
        const sample = await runWorkload(server.port, cfg);
        const key = `${entry.label}|${cfg.tag}`;
        results.set(key, [...results.get(key) ?? [], sample]);
        console.log(
          `  r${round + 1} ${entry.label.padEnd(16)} ${cfg.tag.padEnd(6)}: ` +
          `${String(sample.reqPerSec).padStart(6)} req/s | p50=${sample.p50Ms.toFixed(2)}ms | p99=${sample.p99Ms.toFixed(2)}ms`,
        );
      }
      const mem = await watch.finish();
      if (mem !== undefined) memory.set(entry.label, [...memory.get(entry.label) ?? [], mem]);
    } finally {
      watch.stop();
      await server.stop();
    }
  }
}

const headerCols = workloads.map((w) => w.tag);
const lines: string[] = [
  `# Listening Room (${pageCount} pages)`,
  '',
  `Node ${process.version}, Bun ${Bun.version}, ${cpus()[0]?.model ?? 'unknown CPU'}, ${rounds} rounds × ${seconds}s (warmup ${warmup}s).`,
  '',
  `| Framework | Version | ${headerCols.join(' | ')} |`,
  `|---|---|${headerCols.map(() => '---:').join('|')}|`,
];

const summary: Record<string, Record<string, Sample>> = {};
for (const entry of entries) {
  summary[entry.label] = {};
  const cells = workloads.map((cfg) => {
    const list = results.get(`${entry.label}|${cfg.tag}`) ?? [];
    const med: Sample = {
      reqPerSec: Math.round(median(list.map((s) => s.reqPerSec))),
      p50Ms: Number(median(list.map((s) => s.p50Ms)).toFixed(2)),
      p95Ms: Number(median(list.map((s) => s.p95Ms)).toFixed(2)),
      p99Ms: Number(median(list.map((s) => s.p99Ms)).toFixed(2)),
      bytes: list[0]?.bytes ?? 0,
    };
    summary[entry.label]![cfg.tag] = med;
    return `${med.reqPerSec.toLocaleString('en-US')} (${med.p50Ms}ms)`;
  });
  lines.push(`| ${entry.label} | ${versionOf(entry.id)} | ${cells.join(' | ')} |`);
}

const markdown = lines.join('\n') + '\n';
writeFileSync(join(OUT, 'listening-room.md'), markdown);
writeFileSync(
  join(OUT, 'listening-room.json'),
  JSON.stringify({
    date: new Date().toISOString(),
    pages: pageCount,
    rounds,
    seconds,
    warmup,
    node: process.version,
    bun: Bun.version,
    summary,
    memory: Object.fromEntries(memory),
  }, null, 2) + '\n',
);
console.log('\n' + markdown);
