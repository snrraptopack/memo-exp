/** Default to correctness. Short paired timings and CPU profiles are opt-in. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import puppeteer, { type Page } from 'puppeteer-core';
import { executablePath } from './browser';
import { mean, report } from './report';
import { cache, checkMatrix, compileApp, loadApp, type Samples, type Store } from './harness';

const args = process.argv.slice(2);
const option = (name: string) => args.find(arg => arg.startsWith('--' + name + '='))?.slice(name.length + 3);
function label(value: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(value) || value === 'current') throw Error('Invalid build label ' + value);
  return value;
}
function count(name: string, fallback: number) {
  const value = option(name);
  if (value === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(value)) throw Error('Expected a positive ' + name);
  return Number(value);
}
const baselines = option('baseline')?.split(',').map(label) ?? [];
if (new Set(baselines).size !== baselines.length) throw Error('Use each baseline only once');
const save = option('save');
const snapshot = save === undefined ? undefined : label(save);
const focus = option('focus');
const filter = option('filter');
const profile = args.includes('--profile');
const source = args.includes('--source');
const full = args.includes('--full');
const iterations = count('iterations', 0);
const warmup = count('warmup', 0);
const rounds = count('rounds', 40);
const passes = count('passes', baselines.length ? 2 : 1);
const selected = option('store');
const stores: Store[] = ['setter', 'class'];
if (source && (!profile || baselines.length || snapshot)) throw Error('Use --source with --profile only, outside build comparisons');
if (selected && !stores.some(store => selected === store)) throw Error('Expected --store=class or --store=setter');
if (profile && !focus) throw Error('Supply --focus=... to profile specific cases');
if (filter !== undefined && (!filter || !iterations)) throw Error('Supply --iterations=N with a nonempty upstream filter');
if (warmup && !iterations) throw Error('Use --warmup=N with --iterations=N for upstream timing');
if (full && !iterations || focus && iterations) throw Error('Use --iterations=N for upstream timing or --focus=... for JS diagnostics');

async function replay(page: Page, repeat: number) {
  return page.evaluate(({ pattern, repeat }) => {
    const regex = new RegExp(pattern);
    const cases = window.uibench.config.tests.filter(t => regex.test(t.name));
    if (cases.length === 0) throw Error('No cases match ' + pattern);
    const times: Samples = {};
    // A named frame separates updates from the setup work in a CPU profile.
    function targetUpdate(value: unknown) { window.update(value); }
    for (const test of cases) {
      const elapsed: number[] = [];
      for (let i = 0; i < repeat; i++) {
        window.update(test.from);
        const start = performance.now();
        targetUpdate(test.to);
        elapsed.push(performance.now() - start);
      }
      times[test.name] = elapsed;
    }
    return times;
  }, { pattern: focus!, repeat });
}

async function capture(page: Page, name: string) {
  const session = await page.createCDPSession();
  await session.send('Profiler.enable');
  await session.send('Profiler.setSamplingInterval', { interval: 100 });
  await session.send('Profiler.start');
  await replay(page, rounds);
  const { profile } = await session.send('Profiler.stop');
  await session.detach();
  writeFileSync(join(directory, name + '.cpuprofile'), JSON.stringify(profile));
  const nodes = new Map(profile.nodes.map(n => [n.id, n]));
  const hits = new Map<string, number>();
  let total = 0;
  function collect(id: number, inside: boolean) {
    const node = nodes.get(id)!;
    const fn = node.callFrame.functionName;
    const active = inside || fn === 'targetUpdate';
    if (active && node.hitCount) {
      const key = fn || 'line ' + (node.callFrame.lineNumber + 1);
      total += node.hitCount;
      hits.set(key, (hits.get(key) ?? 0) + node.hitCount);
    }
    for (const child of node.children ?? []) collect(child, active);
  }
  collect(profile.nodes[0]!.id, false);
  const top = [...hits].sort((a, b) => b[1] - a[1]).slice(0, 15);
  console.log(name, total, 'update samples', top.map(([fn, n]) => fn + ' ' + (100 * n / total).toFixed(1) + '%').join(', '));
}

const builds: { name: string; bundle: string }[] = [];
for (const store of stores) {
  if (selected && selected !== store) continue;
  const path = (id: string) => join(cache, id + '-' + store + '.js');
  for (const baseline of baselines) {
    builds.push({ name: baseline + '-' + store, bundle: readFileSync(path(baseline), 'utf8') });
  }
  const bundle = await compileApp(store, source);
  if (snapshot) writeFileSync(path(snapshot), bundle, { flag: 'wx' });
  builds.push({ name: 'current-' + store, bundle });
}
const directory = join(cache, String(Date.now()));
if (iterations || focus) {
  mkdirSync(directory);
  console.log('Run files', directory);
  for (const build of builds) writeFileSync(join(directory, build.name + '.js'), build.bundle);
}
const browser = await puppeteer.launch({ executablePath, headless: true, protocolTimeout: 180000 });
try {
  console.log(await browser.version(), focus ? 'focused JS replay' : iterations ? full ? 'full render' : 'upstream JS' : 'desktop checks');
  for (let pass = 1; pass <= passes; pass++) {
    for (const { name, bundle } of builds) {
      const { page, samples } = await loadApp(browser, bundle, iterations + warmup, full, filter);
      try {
        if (focus) await replay(page, 5);
        if (iterations || focus) {
          const batch = focus ? await replay(page, rounds) : samples;
          // UIBench visits each selected test once per iteration. Keep the
          // initial iterations in the artifact, outside the reported medians.
          const initial: Samples = {};
          if (warmup) {
            for (const [key, values] of Object.entries(batch)) initial[key] = values.splice(0, warmup);
          }
          console.log(name, 'pass', pass, 'geometric mean of case medians (ms)', mean(batch));
          writeFileSync(join(directory, name + '-' + pass + '.json'), JSON.stringify({ args, version: await browser.version(), initial, batch }));
        }
        if (profile) await capture(page, name + '-' + pass);
        if (pass === 1) console.log(name, await checkMatrix(page), 'cases passed');
      } finally {
        await page.close();
      }
    }
    builds.reverse();
  }
} finally {
  await browser.close();
}
if (iterations || focus) report(directory);
