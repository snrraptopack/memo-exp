/** What `auwla desktop` says of an app that closed by itself (`src/desktop/desktop-report.ts`). */
import { expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DESKTOP_REPORT, endOf, runReported } from '../src/desktop/desktop-report.ts';

it('names the way an app ended', () => {
  expect(endOf(0, null)).toBeUndefined();
  expect(endOf(3221225477, null)).toBe('it used memory that is not its own (access violation), 0xC0000005');
  // Some report the same code as a number below zero.
  expect(endOf(-1073741795, null)).toBe('a check in its own code failed (illegal instruction), 0xC000001D');
  expect(endOf(1, null)).toBe('it ended with code 1');
  expect(endOf(null, 'SIGTRAP')).toBe('it was ended by SIGTRAP');
});

it('keeps what the app printed, and how it ended', async () => {
  const root = mkdtempSync(join(tmpdir(), 'auwla-report-'));
  try {
    expect(await runReported(process.execPath, ['-e', 'console.log("a line"); process.exit(3)'], root)).toBe(3);
    const report = readFileSync(join(root, DESKTOP_REPORT), 'utf8');
    expect(report).toContain('a line\n');
    expect(report).toContain('The app closed by itself: it ended with code 3.');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
