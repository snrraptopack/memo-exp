/**
 * One command for the benchmark VM: `bun run bench:vm`.
 *
 * Builds the packages, then runs, with this checkout's compiler (or a snapshot's,
 * `--compiler=<entry>`, `bench/load-compiler.ts`):
 *
 * 1. the DOM suite: auwla against vanilla JS, every state placement
 *    (component rows, inline rows, module/component state) and the mutable/
 *    immutable update styles, in headless Chrome (`bench/dom/`);
 * 2. the navigation suite: an app with component routes, with and without the route-regions pass
 *    and with no pass, in headless Chrome (`bench/navigation/`);
 * 3. the pinned Octane suite: auwla against nine frameworks
 *    (`bench/octane/`), set up on first use.
 *
 * Every report is copied into `bench/results/<time>-<commit>/` (`-custom` for a snapshot),
 * with a summary in its README.md. Tracked files the builds regenerate are
 * restored afterwards, so the checkout stays clean and `git pull` works.
 *
 *   bun run bench:vm                       everything, timed
 *   bun run bench:vm --quick               correctness gates and one Octane sample (minutes)
 *   bun run bench:vm --only=dom            or --only=navigation, --only=octane
 *   bun run bench:vm --before-ref=d6e678b  also compare with a baseline commit, side by side; Octane
 *                                          runs the pair in both orders (octane-alternated.md)
 *   bun run bench:vm --compiler=<entry>    a snapshot compiler's src/index.ts, for reference
 *   bun run bench:vm --no-build            skip `bun run build`
 *
 * The old compiler was deleted with Phase 10's exit; `--before-ref=d6e678b` still compares with it,
 * since the baseline brings its own compiler.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const usage = 'bun run bench:vm [--quick] [--only=dom|navigation|octane] [--before-ref=COMMIT] [--compiler=<entry>] [--no-build]';
if (args.includes('--help')) {
  console.log(usage);
  process.exit(0);
}
const option = (name: string) => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const unknown = args.filter(arg => !['--quick', '--no-build'].includes(arg)
  && !/^--(only|before-ref|compiler)=.+$/.test(arg));
if (unknown.length > 0) throw new Error(`Unknown options: ${unknown.join(' ')}\n${usage}`);
const quick = args.includes('--quick');
const only = option('only');
if (only !== undefined && only !== 'dom' && only !== 'navigation' && only !== 'octane') {
  throw new Error('--only must be dom, navigation or octane');
}
/** A snapshot compiler's entry, or undefined for this checkout's. */
const compiler = option('compiler');
if (compiler === 'next' || compiler === 'old') {
  throw new Error('--compiler takes a snapshot compiler\'s entry path; there is one compiler now');
}
const beforeRef = option('before-ref');

const root = resolve(import.meta.dirname, '..');
const dom = resolve(root, 'bench/dom');
const octane = resolve(root, 'bench/octane');
// Every child process inherits the choice (`bench/load-compiler.ts`).
const env = { ...process.env, BENCH_COMPILER: compiler === undefined ? '' : resolve(compiler) };

async function run(command: string[], cwd = root): Promise<void> {
  console.log(`\n$ ${command.join(' ')}`);
  const child = Bun.spawn(command, { cwd, env, stdout: 'inherit', stderr: 'inherit' });
  const code = await child.exited;
  if (code !== 0) throw new Error(`${command.join(' ')} exited with ${code}`);
}

function git(...gitArgs: string[]): string {
  const result = Bun.spawnSync(['git', ...gitArgs], { cwd: root });
  return result.success ? result.stdout.toString().trim() : '';
}

const bun = process.execPath;
const commit = git('rev-parse', 'HEAD');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = resolve(root, 'bench/results', `${stamp}-${commit.slice(0, 8)}${compiler === undefined ? '' : '-custom'}`);
mkdirSync(output, { recursive: true });

// Generated DOM files carry the compiler: `compiled-*.ts` (this checkout's) or
// `compiled-*.custom.ts` (a snapshot), and the same for the reports.
const suffix = compiler === undefined ? '' : '.custom';
// The DOM builds regenerate these tracked files; put back the ones that were
// clean, so a timing run never leaves the checkout dirty.
const tracked = [
  ...readdirSync(dom).filter(file => /^compiled-.*\.ts$/.test(file)),
  `state-placement-results${suffix}.md`, `state-placement-latest${suffix}.json`,
].map(file => `bench/dom/${file}`).filter(path => git('ls-files', '--', path) !== '');
const clean = tracked.filter(path => git('status', '--porcelain', '--', path) === '');
function restore(): void {
  if (clean.length > 0) git('checkout', '--', ...clean);
}

const steps: { name: string; ok: boolean; detail: string }[] = [];
async function step(name: string, body: () => Promise<string | void>): Promise<void> {
  console.log(`\n=== ${name}`);
  const started = performance.now();
  try {
    const detail = await body();
    const seconds = ((performance.now() - started) / 1000).toFixed(0);
    steps.push({ name, ok: true, detail: `${detail ?? 'done'} (${seconds} s)` });
  } catch (error) {
    console.error(error);
    steps.push({ name, ok: false, detail: String((error as Error).message ?? error).split('\n')[0]! });
  }
}

/** Copy a report into the results folder, if the step wrote it. */
function collect(from: string, to: string): boolean {
  if (!existsSync(from)) return false;
  cpSync(from, resolve(output, to), { recursive: true });
  return true;
}

if (!args.includes('--no-build')) {
  await step('build the packages', () => run([bun, 'run', 'build']));
}

if (only === undefined || only === 'dom') {
  await step('DOM suite: auwla against vanilla JS', async () => {
    try {
      await run([bun, 'run', 'bench/dom/build.ts']);
      await run([bun, 'run', 'bench/dom/state-placement-build.ts']);
      await run([bun, 'run', 'bench/dom/update-style-build.ts']);
      await run([bun, 'run', 'bench/dom/bundle.ts', 'bench/dom/state-placement-browser.ts',
        'bench/dom/dist/state-placement-browser-bundle.js']);
      await run([bun, 'run', 'bench/dom/state-placement-run.ts', ...(quick ? ['--validate-only'] : [])]);
      if (quick) return 'all correctness gates passed (no timings with --quick)';
      collect(resolve(dom, `state-placement-results${suffix}.md`), 'dom-state-placement.md');
      collect(resolve(dom, `state-placement-latest${suffix}.json`), 'dom-state-placement.json');
      collect(resolve(dom, 'dist/update-style/results.md'), 'dom-update-styles.md');
      collect(resolve(dom, 'dist/update-style/results.json'), 'dom-update-styles.json');
      return 'gates passed; timings in dom-state-placement.md and dom-update-styles.md';
    } finally {
      restore();
    }
  });
  if (beforeRef !== undefined && !quick) {
    await step(`DOM comparison with ${beforeRef}`, async () => {
      await run([bun, 'run', 'bench/dom/compare.ts', `--before-ref=${beforeRef}`]);
      const reports = resolve(dom, 'dist/compare');
      const newest = readdirSync(reports).map(name => resolve(reports, name))
        .filter(path => existsSync(resolve(path, 'results.md')))
        .sort((left, right) => Bun.file(resolve(right, 'results.md')).lastModified - Bun.file(resolve(left, 'results.md')).lastModified)[0];
      if (newest === undefined || !collect(resolve(newest, 'results.md'), 'dom-compare.md')) {
        throw new Error('the comparison wrote no report');
      }
      collect(resolve(newest, 'results.json'), 'dom-compare.json');
      return 'before/after timings in dom-compare.md';
    });
  }
}

if (only === undefined || only === 'navigation') {
  await step('Navigation suite: compiled route regions with and without their pass', async () => {
    await run([bun, 'run', 'bench/navigation/run.ts', ...(quick ? ['--validate-only'] : [])]);
    if (quick) return 'all correctness gates passed (no timings with --quick)';
    const reports = resolve(root, 'bench/navigation/dist');
    if (!collect(resolve(reports, `results${suffix}.md`), 'navigation.md')) throw new Error('the navigation suite wrote no report');
    collect(resolve(reports, `results${suffix}.json`), 'navigation.json');
    return 'timings in navigation.md';
  });
}

if (only === undefined || only === 'octane') {
  const results = resolve(octane, 'results');
  /** Run the Octane suite with `options`; the folder it wrote, copied into this run's as `to`. */
  async function octaneRun(options: string[], to: string): Promise<string> {
    const before = new Set(existsSync(results) ? readdirSync(results) : []);
    await run([bun, 'run', 'bench/octane/run.ts', ...options]);
    const created = readdirSync(results).filter(name => !before.has(name)).sort().at(-1);
    if (created === undefined || !collect(resolve(results, created), to)) throw new Error('Octane wrote no results');
    return resolve(results, created);
  }
  await step('Octane suite: auwla against nine frameworks', async () => {
    const ready = git('-C', 'bench/octane/upstream', 'rev-parse', 'HEAD') !== ''
      && existsSync(resolve(octane, 'upstream/benchmarks/js-framework/node_modules'));
    if (!ready) await run([bun, 'run', 'bench/octane/setup.ts']);
    await octaneRun([...(quick ? ['--smoke'] : []), ...(beforeRef !== undefined && !quick ? [`--before-ref=${beforeRef}`] : [])], 'octane');
    return quick ? 'one sample per scenario (--smoke); see octane/results.md' : 'see octane/results.md';
  });
  // The suite times its targets one after another, so in the run above the baseline always runs
  // just before this checkout. Order alone moved the columns apart (`wiki3/measurements.md`,
  // 2026-12-05): run the pair again the other way round and report both orders and their mean,
  // as the DOM comparison alternates.
  if (beforeRef !== undefined && !quick) {
    await step('Octane: the baseline pair again, this checkout first', async () => {
      const first = resolve(output, 'octane/results.json');
      const second = await octaneRun(['--targets=auwla', `--before-ref=${beforeRef}`, '--comparison-order=after-first'], 'octane-after-first');
      const table = alternated(JSON.parse(readFileSync(first, 'utf8')), JSON.parse(readFileSync(resolve(second, 'results.json'), 'utf8')));
      writeFileSync(resolve(output, 'octane-alternated.md'), table);
      return 'both orders and their mean in octane-alternated.md';
    });
  }
}

interface OctaneResults {
  suites: { suite: string; targets: { name: string; ops: Record<string, { median?: number }> }[] }[];
}

/** Each scenario's median for the baseline and this checkout, in each order, and their means. */
function alternated(beforeFirst: OctaneResults, afterFirst: OctaneResults): string {
  const median = (results: OctaneResults, suite: string, target: string, op: string) =>
    results.suites.find(entry => entry.suite === suite)?.targets.find(entry => entry.name === target)?.ops[op]?.median;
  const format = (value: number | undefined) => value === undefined ? '-' : value.toFixed(1);
  const mean = (a: number | undefined, b: number | undefined) => a === undefined || b === undefined ? undefined : (a + b) / 2;
  const lines = [
    '# Octane, baseline and this checkout in both orders',
    '',
    `Baseline \`${beforeRef}\`, this checkout \`${commit.slice(0, 8)}\`. Medians in ms. "Before first" is the full run, where the`,
    'baseline runs just before this checkout; "after first" is a second run of the pair the other way round.',
    'Compare the means: the order a target runs in moved earlier results by more than the code did.',
    '',
    '| Suite | Scenario | Baseline, before first | This, before first | Baseline, after first | This, after first | Baseline mean | This mean |',
    '|---|---|---:|---:|---:|---:|---:|---:|',
  ];
  for (const suite of beforeFirst.suites) {
    const ops = Object.keys(suite.targets.find(target => target.name === 'auwla')?.ops ?? {});
    for (const op of ops) {
      const b1 = median(beforeFirst, suite.suite, 'auwla-before', op);
      const a1 = median(beforeFirst, suite.suite, 'auwla', op);
      const b2 = median(afterFirst, suite.suite, 'auwla-before', op);
      const a2 = median(afterFirst, suite.suite, 'auwla', op);
      lines.push(`| ${suite.suite} | ${op} | ${format(b1)} | ${format(a1)} | ${format(b2)} | ${format(a2)} | ${format(mean(b1, b2))} | ${format(mean(a1, a2))} |`);
    }
  }
  return lines.join('\n') + '\n';
}

const failed = steps.filter(entry => !entry.ok);
const summary = [
  '# Benchmark run',
  '',
  `- Commit: \`${commit}\`${git('status', '--porcelain', '--untracked-files=no') === '' ? '' : ' (with uncommitted changes)'}`,
  `- Compiler: ${compiler === undefined ? "this checkout's (`packages/compiler`)" : `snapshot \`${compiler}\``}`,
  `- Mode: ${quick ? 'quick (correctness gates, one Octane sample)' : 'full'}${beforeRef === undefined ? '' : `, baseline ${beforeRef}`}`,
  `- Machine: ${cpus()[0]?.model ?? 'unknown CPU'}, ${cpus().length} logical CPUs, ${(totalmem() / 2 ** 30).toFixed(0)} GiB, ${process.platform}`,
  `- Bun ${Bun.version}; started ${stamp}`,
  '',
  '| Step | Result |',
  '|---|---|',
  ...steps.map(entry => `| ${entry.name} | ${entry.ok ? 'ok' : '**failed**'}: ${entry.detail.replaceAll('|', '\\|')} |`),
  '',
];
writeFileSync(resolve(output, 'README.md'), summary.join('\n'));
console.log(`\n${summary.join('\n')}\nResults: ${output}`);
if (failed.length > 0) process.exit(1);
