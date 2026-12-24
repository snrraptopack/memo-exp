/**
 * The report `auwla desktop` writes, `.auwla/desktop-report.txt`: the window's side of it is `desktop/report.js`. This
 * adds what the program itself prints, among it Lynx's own errors, and how it ended.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The report, in the project's folder. */
export const DESKTOP_REPORT = join('.auwla', 'desktop-report.txt');

/** How Windows names the end of a program that did something it may not. The others are shown as they are. */
const WINDOWS_ENDS: Readonly<Record<number, string>> = {
  0xC0000005: 'it used memory that is not its own (access violation)',
  0xC0000409: 'it stopped itself after finding its memory damaged (fail fast)',
  0xC0000374: 'its memory was damaged (heap corruption)',
  0xC00000FD: 'it called itself too deep (stack overflow)',
  0x80000003: 'a check in its own code failed (breakpoint)',
  0xC000001D: 'a check in its own code failed (illegal instruction)',
};

/** What an exit code says, or nothing for an app that was closed as usual. */
export function endOf(code: number | null, signal: string | null): string | undefined {
  if (code === 0) {
    return undefined;
  }
  if (code === null) {
    return `it was ended by ${signal}`;
  }
  // Windows' codes are above 0x80000000, and may come as numbers below zero.
  const unsigned = code >>> 0;
  if (unsigned >= 0x80000000) {
    const hex = `0x${unsigned.toString(16).toUpperCase()}`;
    return WINDOWS_ENDS[unsigned] === undefined ? `it crashed with ${hex}` : `${WINDOWS_ENDS[unsigned]}, ${hex}`;
  }
  return `it ended with code ${code}`;
}

/** Lines Lynx prints by the hundred that say nothing of the app. */
const CHATTER = /^.*(?:VERBOSE:|target view: \d+ not found|ExtensionModuleImpl).*\r?\n?/gm;

/** Lynxtron says so in the terminal when a signal ended the app, and gives 1 itself. */
const ENDED_BY_SIGNAL = /exited with signal (\w+)/;

/**
 * Run the desktop app, showing its output and keeping it in a new report. Gives its exit code, and says where the report is
 * when it ended in another way than by being closed.
 */
export function runReported(command: string, args: readonly string[], root: string): Promise<number> {
  const file = join(root, DESKTOP_REPORT);
  mkdirSync(join(root, '.auwla'), { recursive: true });
  writeFileSync(file, `${new Date().toISOString()}  Started on ${process.platform}.\n`);

  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args, '--report', file], { cwd: root, stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true });
    let signal: string | undefined;
    for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]] as const) {
      from.on('data', (text: Buffer) => {
        to.write(text);
        appendFileSync(file, text.toString().replace(CHATTER, ''));
        signal ??= ENDED_BY_SIGNAL.exec(text.toString())?.[1];
      });
    }
    child.once('error', reject);
    // Once all it printed has come, and not as it ends.
    child.once('close', (code, ownSignal) => {
      const end = signal === undefined ? endOf(code, ownSignal) : endOf(null, signal);
      if (end !== undefined) {
        appendFileSync(file, `${new Date().toISOString()}  The app closed by itself: ${end}.\n`);
        console.error(`\nThe app closed by itself: ${end}.\nWhat happened before is in ${DESKTOP_REPORT}.`);
      }
      resolve(code ?? 1);
    });
  });
}
