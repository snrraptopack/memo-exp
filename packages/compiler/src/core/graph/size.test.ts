/**
 * Classification must grow with the module, not with its square: a query that
 * scans the whole module once per binding or call made 200 one-line components
 * take 23 seconds (2026-10-21). Timing ratios keep this test independent of the
 * machine's speed.
 */
import { expect, it } from 'bun:test';
import { parseModule } from '../parse';
import { resolve } from '../resolve';
import { classifyGraph } from './classify';

function components(count: number): string {
  const lines: string[] = [];
  for (let index = 0; index < count; index++) {
    lines.push(`export function C${index}({ items }) {
      let total = 0;
      for (const item of items) total += item.value;
      const label = format(total);
      console.log(label);
      return <p onClick={() => total++}>{label}</p>;
    }`);
  }
  return lines.join('\n');
}

function classifyTime(count: number): number {
  const resolved = resolve([parseModule('./App.tsx', components(count))], {});
  const start = performance.now();
  classifyGraph(resolved);
  return performance.now() - start;
}

/** The fastest of `runs` classifications: a collection or another test's load only adds time. */
function fastest(count: number, runs: number): number {
  let best = Infinity;
  for (let run = 0; run < runs; run++) best = Math.min(best, classifyTime(count));
  return best;
}

it('classification time grows linearly with the module', () => {
  classifyTime(200); // warm up the JIT
  // Two runs each failed the bound in the full compiler run under load (10.3x, 2026-12-12) and
  // passed alone; five leave a pause out of at least one.
  const small = fastest(200, 5);
  const large = fastest(800, 5);
  // Four times the code: linear is about 4x, quadratic about 16x.
  expect(large / small).toBeLessThan(10);
}, 60_000);
