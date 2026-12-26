/**
 * The same page in each framework: how fast its server renders it, what a visitor waits for and
 * downloads, and what a developer waits for (`README.md`).
 *
 *     bun pages.ts                        install, build and measure everything
 *     bun pages.ts --only=auwla,vessel    some of the frameworks
 *     bun pages.ts --parts=visits         some of requests, visits, builds and development
 *     bun pages.ts --quick                once each: does it all run
 *     bun pages.ts --no-build             the builds that are there already
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import type { LoadResult } from '../server/load';
import { APPS, type App, type Runtime } from './apps';
import { closeBrowser, openBrowser } from './calls';
import { clearCaches, develop, type Development } from './development';
import { watchMemory, type MemoryResult } from './memory';
import { build, load, median, pinned, prepare, start, versionOf } from './servers';
import { compressing, visit, type Visit } from './visits';

const OUT = join(import.meta.dirname, 'out');
const PAGE = '/records/one';
const option = (name: string) => process.argv.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
const quick = process.argv.includes('--quick');
const only = option('only')?.split(',');
const parts = option('parts')?.split(',') ?? ['requests', 'visits', 'builds', 'development'];
const rounds = Number(option('rounds') ?? (quick ? 1 : 3));
const seconds = Number(option('seconds') ?? (quick ? 0.5 : 3));
const warmup = Number(option('warmup') ?? (quick ? 0.5 : 10));
const connections = Number(option('connections') ?? 32);
const visits = Number(option('visits') ?? (quick ? 1 : 10));
const edits = Number(option('edits') ?? (quick ? 2 : 10));

const apps = APPS.filter((app) => only === undefined || only.includes(app.name));
if (apps.length === 0) throw new Error(`--only takes ${APPS.map((app) => app.name).join(', ')}`);
const runtimesOf = (app: App): readonly Runtime[] => (app.pagesOnly ? ['node'] : ['node', 'bun']);
/** Alternate the order, so that a machine that slows down does not favour the first. */
const inTurn = (round: number) => (round % 2 === 0 ? apps : [...apps].reverse());

function add<T>(to: Map<string, T[]>, key: string, value: T): void {
  to.set(key, [...to.get(key) ?? [], value]);
}

/** The whole page, made anew for each request, before anything is timed. */
async function check(app: App, origin: string): Promise<void> {
  const ask = async () => {
    const response = await fetch(origin + PAGE, { headers: { accept: 'text/html' } });
    const html = (await response.text()).replaceAll(/<!--.*?-->/g, '');
    const serial = /<footer id="?serial"?[^>]*>([0-9a-f-]{36})</.exec(html)?.[1];
    const whole = html.includes('>Listening room</h1>') && html.includes('On air: one') && (html.match(/<li[ >]/g) ?? []).length === 50;
    if (response.status !== 200 || !whole || serial === undefined) throw new Error(`${app.name} answered ${response.status} ${html.slice(0, 1500)}`);
    return serial;
  };
  if (await ask() === await ask()) throw new Error(`${app.name} answered with a page it had kept`);
}

const requests = new Map<string, LoadResult[]>();
const memory = new Map<string, MemoryResult[]>();
const seen = new Map<string, Visit[]>();
const built = new Map<string, number[]>();
const developed = new Map<string, Development[]>();

for (const app of apps) {
  if (process.argv.includes('--no-build')) break;
  await prepare(app);
  for (const runtime of app.output === undefined ? ['node'] as const : runtimesOf(app)) {
    console.log(`building ${app.name}${app.output === undefined ? '' : ` for ${runtime}`}`);
    await build(app, runtime);
  }
}

if (parts.includes('requests')) {
  for (let round = 0; round < rounds; round++) {
    console.log(`requests, round ${round + 1} of ${rounds}`);
    for (const app of inTurn(round)) {
      for (const runtime of runtimesOf(app)) {
        const server = await start(app, runtime);
        const watch = watchMemory(server.pid);
        try {
          await check(app, server.origin);
          watch.during('page');
          const request = { method: 'GET', path: PAGE, headers: { accept: 'text/html' } };
          add(requests, `${runtime}|${app.name}`, await load(server.port, request, { connections, seconds, warmup }));
          const held = await watch.finish();
          if (held !== undefined) add(memory, `${runtime}|${app.name}`, held);
        } finally {
          watch.stop();
          await server.stop();
        }
      }
    }
  }
}

const browser = await openBrowser();

if (parts.includes('visits')) {
  for (const app of apps) {
    console.log(`visits to ${app.name}`);
    const server = await start(app, 'node');
    const proxy = compressing(server.origin);
    try {
      // The first is only to warm the server.
      await visit(browser, proxy, false);
      for (let index = 0; index < visits; index++) {
        for (const onPhone of [false, true]) add(seen, `${app.name}|${onPhone ? 'phone' : 'desktop'}`, await visit(browser, proxy, onPhone));
      }
    } finally {
      await proxy.stop();
      await server.stop();
    }
  }
}

if (parts.includes('builds')) {
  for (let round = 0; round < rounds; round++) {
    console.log(`builds, round ${round + 1} of ${rounds}`);
    for (const app of inTurn(round)) {
      clearCaches(app);
      add(built, app.name, await build(app, 'node'));
    }
  }
}

if (parts.includes('development')) {
  for (let round = 0; round < rounds; round++) {
    console.log(`development, round ${round + 1} of ${rounds}`);
    for (const app of inTurn(round)) add(developed, app.name, await develop(browser, app, edits));
  }
}
await closeBrowser(browser);

const lines: string[] = [];
const table = (title: string, columns: readonly string[], row: (app: App) => readonly string[] | undefined) => {
  lines.push('', title, '', `| | ${columns.join(' | ')} |`, `|---|${columns.map(() => '---:').join('|')}|`);
  for (const app of apps) {
    const cells = row(app);
    if (cells !== undefined) lines.push(`| ${app.name} ${versionOf(app)} | ${cells.join(' | ')} |`);
  }
};
const middle = <T>(values: readonly T[], of: (value: T) => number) => median(values.map(of));
const kilobytes = (bytes: number) => (bytes / 1000).toFixed(1);

const nodeVersion = Bun.spawnSync(['node', '--version']).stdout.toString().trim();
if (requests.size > 0) {
  for (const runtime of ['node', 'bun'] as const) {
    const title = runtime === 'node' ? `Node ${nodeVersion.slice(1)}` : `Bun ${Bun.version}`;
    table(`${title}, the page`, ['pages per second', 'median, ms', 'p99, ms', 'memory under load, MB', 'peak, MB'], (app) => {
      const results = requests.get(`${runtime}|${app.name}`);
      const held = memory.get(`${runtime}|${app.name}`);
      return results && [
        middle(results, (result) => result.requestsPerSecond).toLocaleString('en-US'),
        middle(results, (result) => result.p50).toFixed(2),
        middle(results, (result) => result.p99).toFixed(2),
        held === undefined ? '-' : String(Math.round(middle(held, (result) => result.loaded))),
        held === undefined ? '-' : String(Math.round(Math.max(...held.map((result) => result.peak)))),
      ];
    });
  }
}
if (seen.size > 0) {
  table('What a visit downloads, kB compressed', ['HTML', 'JavaScript'], (app) => {
    const all = seen.get(`${app.name}|desktop`)!;
    return [kilobytes(middle(all, (one) => one.html)), kilobytes(middle(all, (one) => one.scripts))];
  });
  for (const [kind, title] of [['phone', 'A phone on a slow network, ms'], ['desktop', 'This machine, ms']] as const) {
    table(title, ['page shown', 'first click works', 'next page'], (app) => {
      const all = seen.get(`${app.name}|${kind}`)!;
      return [middle(all, (one) => one.shown), middle(all, (one) => one.firstClick), middle(all, (one) => one.nextPage)].map((value) => value.toFixed(0));
    });
  }
}
if (built.size > 0 || developed.size > 0) {
  table('Development, ms', ['production build', 'dev server until a click works', 'edit until shown', 'state kept'], (app) => {
    const all = developed.get(app.name);
    const each = all?.flatMap((one) => one.edits) ?? [];
    return [
      built.has(app.name) ? median(built.get(app.name)!).toFixed(0) : '-',
      all === undefined ? '-' : middle(all, (one) => one.start).toFixed(0),
      all === undefined ? '-' : median(each).toFixed(0),
      all === undefined ? '-' : `${all.reduce((sum, one) => sum + one.kept, 0)} of ${each.length}`,
    ];
  });
}
lines.push('', `${cpus()[0]?.model}; requests: ${connections} connections, ${rounds} × ${seconds} s after ${warmup} s of warm-up${pinned ? ', server and load on a core each' : ''}; ${visits} visits; ${rounds} builds and dev starts.`);
console.log(lines.join('\n'));
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'pages.md'), `${lines.join('\n').trim()}\n`);
writeFileSync(join(OUT, 'pages.json'), JSON.stringify(Object.fromEntries(Object.entries({ requests, memory, visits: seen, builds: built, development: developed })
  .map(([name, results]) => [name, Object.fromEntries(results as Map<string, unknown>)])), null, 2));
process.exit(0);
