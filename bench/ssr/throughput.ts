/**
 * Server render throughput: the 1,000-row table of the external SSR comparison (Vue, Svelte,
 * Solid, React), rendered to a string the way a server sends it.
 *
 *   bun run bench:ssr:throughput            # gate, then seven 2-second rounds per marker policy
 *   bun run bench:ssr:throughput --quick    # gate only, then one short round (a correctness check)
 *
 * The gate comes first: each policy's HTML must equal `table-1000/expected.ts`, written by hand
 * from the data, before anything is timed. Timing encodes each result to bytes, as a server writing
 * the response does, so the engine builds the whole string (an unread rope would time nothing).
 * Compare runs on one otherwise idle host; this machine only checks the gate.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileModules } from '@auwla/compiler';
import { renderToString } from '@auwla/server';
import { expectedHtml } from './table-1000/expected';

const quick = process.argv.includes('--quick');
const ROUNDS = quick ? 1 : 7;
const ROUND_MS = quick ? 200 : 2000;
const WARMUP = quick ? 20 : 300;

const fixture = join(import.meta.dirname, 'table-1000');
const outDir = join(import.meta.dirname, 'dist', 'table-1000');
const MODULE = './App.auwla';
const KEY = `${MODULE}#App`;

/**
 * Compiles the table as an application compiles its server (`routedEnvironment: 'server'`), with
 * `data.js` left out of the program as the external comparison did.
 */
async function compileTable(): Promise<Parameters<typeof renderToString>[0]> {
  mkdirSync(outDir, { recursive: true });
  const output = compileModules(
    { [MODULE]: readFileSync(join(fixture, 'App.auwla'), 'utf8') },
    { entries: [MODULE], resolveImport: () => false, routedEnvironment: 'server' },
  );
  const compiled = output[MODULE];
  if (compiled === undefined) throw new Error('bench: the table did not compile');
  writeFileSync(join(outDir, 'App.js'), compiled);
  copyFileSync(join(fixture, 'data.js'), join(outDir, 'data.js'));
  const module = await import(pathToFileURL(join(outDir, 'App.js')).href) as { App: Parameters<typeof renderToString>[0] };
  return module.App;
}

interface Result {
  readonly policy: string;
  readonly htmlBytes: number;
  readonly rendersPerSecond: number;
  readonly p50: number;
  readonly p99: number;
}

function gate(render: () => string, markers: boolean): string {
  const html = render();
  const expected = expectedHtml(markers, KEY);
  if (html !== expected) {
    let at = 0;
    while (html[at] === expected[at]) at++;
    throw new Error(
      `bench: the ${markers ? 'marked' : 'plain'} table differs from expected.ts at ${at}:\n` +
      `  got      ${JSON.stringify(html.slice(Math.max(0, at - 60), at + 60))}\n` +
      `  expected ${JSON.stringify(expected.slice(Math.max(0, at - 60), at + 60))}`,
    );
  }
  return html;
}

function time(policy: string, render: () => string, html: string): Result {
  let sink = 0;
  const call = (): void => {
    sink += Buffer.from(render(), 'utf8').length;
  };

  for (let i = 0; i < WARMUP; i++) call();

  const perRound: number[] = [];
  const latencies: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    Bun.gc(true);
    let count = 0;
    const start = performance.now();
    while (performance.now() - start < ROUND_MS) {
      const began = performance.now();
      call();
      latencies.push(performance.now() - began);
      count++;
    }
    perRound.push(count / ((performance.now() - start) / 1000));
  }
  if (sink === 0) throw new Error('bench: nothing was rendered');

  latencies.sort((a, b) => a - b);
  perRound.sort((a, b) => a - b);
  const percentile = (p: number): number => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))]!;
  return {
    policy,
    htmlBytes: Buffer.byteLength(html),
    rendersPerSecond: Math.round(perRound[Math.floor(perRound.length / 2)]!),
    p50: Number(percentile(0.5).toFixed(3)),
    p99: Number(percentile(0.99).toFixed(3)),
  };
}

const App = await compileTable();
const policies = [
  { name: 'markers', render: () => renderToString(App, { markers: true }), markers: true },
  { name: 'plain', render: () => renderToString(App, { markers: false }), markers: false },
];

// Every gate passes before anything is timed.
const gated = policies.map((policy) => ({ ...policy, html: gate(policy.render, policy.markers) }));
console.log(`gate: ${gated.map((policy) => policy.name).join(', ')} equal expected.ts`);

const results = gated.map((policy) => time(policy.name, policy.render, policy.html));
console.table(results);
writeFileSync(join(outDir, 'results.json'), JSON.stringify({ date: new Date().toISOString(), quick, runtime: `bun ${Bun.version}`, results }, null, 2));
