/**
 * `filter`, of which Lynx draws one function at a time, and not all of them.
 */
import { partsBy } from '../shared/value-parts.ts';
import type { Pair } from './css-values.ts';

/** Those that it knows. The desktop's draws `blur()` and `grayscale()` alone. */
const KNOWN = /^(?:blur|grayscale|brightness|contrast|saturate)\(/;

/** The declarations for a `filter`, in Lynx's words. What it has nothing for is left out, and the rest of them stay. */
export function filterByPart(value: string): Pair[] {
  if (value.includes('var(') || !value.includes('(')) {
    return [['filter', value]];
  }
  const functions = partsBy(/\s/, value.replace(/\)(?=[a-z])/g, ') '));
  // A build that makes the CSS short writes `grayscale(1)` as `grayscale()`, which Lynx takes for nothing.
  const said = functions.map((one) => one.replace(/^(grayscale|brightness|contrast|saturate|opacity)\(\s*\)$/, '$1(1)'));
  const clear = said.flatMap((one) => /^opacity\((.*)\)$/.exec(one)?.[1] ?? []);
  const known = said.filter((one) => KNOWN.test(one) && !/^(?:brightness|contrast|saturate)\((?:1|100%)\)$|^(?:blur|grayscale)\(0(?:px|%)?\)$/.test(one));
  return [
    ['filter', known[0] ?? (said.some((one) => KNOWN.test(one) || one.startsWith('opacity(')) ? 'none' : value)],
    ...(clear.length === 0 ? [] : [['opacity', String(clear.reduce((all, one) => all * (Number.parseFloat(one) / (one.endsWith('%') ? 100 : 1)), 1))] as const]),
  ];
}
