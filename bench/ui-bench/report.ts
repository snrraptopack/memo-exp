/** Recreate a comparison from a single run's JSON without opening a browser. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Samples } from './harness';

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.floor(sorted.length / 2)]!) / 2;
}

export function mean(samples: Samples) {
  const medians = Object.values(samples).map(median);
  if (medians.some(n => n === 0)) return 'below clock resolution';
  return Math.exp(medians.reduce((sum, n) => sum + Math.log(n), 0) / medians.length).toFixed(4);
}

function group(test: string) {
  const [family, , action] = test.split('/');
  if (family === 'anim') return 'anim';
  if (action?.endsWith('(1)]')) return 'tree single edit';
  if (action?.endsWith('_worst_case]')) return 'tree worst case';
  if (action === '[reverse]') return 'tree reverse';
  return family + ' ' + action;
}

export function report(directory: string) {
  const builds = new Map<string, Samples>();
  for (const file of readdirSync(directory)) {
    const match = /^(.*-(?:setter|class))-\d+\.json$/.exec(file);
    if (!match) continue;
    const { batch }: { batch: Samples } = JSON.parse(readFileSync(join(directory, file), 'utf8'));
    const samples = builds.get(match[1]!) ?? {};
    for (const [test, values] of Object.entries(batch)) (samples[test] ??= []).push(...values);
    builds.set(match[1]!, samples);
  }
  if (!builds.size) throw Error('No samples in ' + directory);
  const rows = new Map<string, Record<string, string | number>>();
  let reference: string | undefined;
  for (const [name, samples] of builds) {
    const counts = JSON.stringify(Object.keys(samples).sort().map(test => [test, samples[test]!.length]));
    reference ??= counts;
    if (counts !== reference) throw Error('Incomplete comparison. The builds have different tests or sample counts.');
    const groups = new Map<string, Samples>();
    for (const [test, values] of Object.entries(samples)) {
      const key = group(test);
      const cases = groups.get(key) ?? {};
      cases[test] = values;
      groups.set(key, cases);
    }
    groups.set('all selected', samples);
    for (const [key, cases] of groups) {
      const row: Record<string, string | number> = rows.get(key) ?? { group: key, cases: Object.keys(cases).length };
      row[name] = mean(cases);
      rows.set(key, row);
    }
  }
  console.log('Geometric mean of case medians across passes (ms)');
  console.table([...rows.values()]);
}

if (import.meta.main) {
  const id = process.argv[2];
  if (!id || !/^\d+$/.test(id)) throw Error('Supply the numeric run ID');
  report(join(import.meta.dirname, '.cache', id));
}
