/** The result of a check as text for a terminal. */
import { formatSize } from '../project/report';
import type { CheckResult } from './index';
import type { CheckedPage, SharedFinding } from './findings';

const HEADINGS = { broken: 'Broken', slow: 'Makes the page slower', access: 'Keeps people out' } as const;

/** So many pages are shown with their own places. The others are only named. */
const MOST_PLACES = 3;

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

function row(cells: readonly string[], widths: readonly number[]): string {
  return cells.map((cell, index) => index === 0 ? cell.padEnd(widths[0]!) : cell.padStart(widths[index]!)).join('  ');
}

function table(pages: readonly CheckedPage[]): string[] {
  const rows = [
    ['Page', 'Score', 'First text', 'Main part', 'Busy', 'Moves', 'JavaScript'],
    ...pages.map(({ path, score, speed, answered }) => [
      path,
      String(score),
      seconds(speed.firstPaint),
      seconds(speed.largestPaint),
      `${Math.round(speed.blocked)} ms`,
      speed.moved.toFixed(2),
      formatSize(answered.filter(({ use }) => use === 'script').reduce((sum, { bytes }) => sum + bytes, 0)),
    ]),
  ];
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((cells) => cells[column]!.length)));
  return rows.map((cells) => `  ${row(cells, widths)}`);
}

function named(pages: readonly string[], all: number): string {
  if (all > 1 && pages.length === all) return 'every page';
  const shown = pages.slice(0, 3).join(', ');
  return pages.length > 3 ? `${shown} and ${pages.length - 3} more` : shown;
}

function finding({ title, advice, pages, places }: SharedFinding, all: number): string[] {
  const lines = [`  ${title} (${named(pages, all)})`];

  for (const { pages: on, details } of places.slice(0, MOST_PLACES)) {
    if (places.length > 1) lines.push(`    ${named(on, all)}:`);
    lines.push(...details.map((detail) => `    - ${detail}`));
  }

  lines.push(`    ${advice}`);
  return lines;
}

export function formatCheck({ pages, findings, notOpened }: CheckResult): string[] {
  const lines = table(pages);
  lines.push('', '  Measured as on a phone with a slow connection. PageSpeed may differ by a few points, and so may two runs.');
  if (pages.some(({ onSlowComputer }) => onSlowComputer)) {
    lines.push('  This computer was too busy to be as quick as a phone, so the times are too long. Close other programs, and check again.');
  }

  for (const kind of ['broken', 'slow', 'access'] as const) {
    const own = findings.filter((found) => found.kind === kind);
    if (own.length === 0) continue;
    lines.push('', HEADINGS[kind]);
    for (const found of own) lines.push('', ...finding(found, pages.length));
  }

  lines.push('', findings.length === 0 ? 'Nothing to fix.' : findings.length === 1 ? '1 thing to fix.' : `${findings.length} things to fix.`);
  if (notOpened.length > 0) lines.push(`Not opened: ${notOpened.join(', ')}. Name an address to open it: auwla check /one/address`);
  return lines;
}
