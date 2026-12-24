/**
 * The desktop app's report, `.auwla/desktop-report.txt`: what the person did in the window, and what went wrong, each
 * with its time. The phone has the like (`app-report.txt`, `auwla android --watch`).
 *
 * Each line is written at once and waited for: when the app is closed from under us, the last lines are the ones that
 * tell why. What Lynx itself prints, and how the app ended, are added by the command that started it (`src/desktop/desktop-report.ts`).
 */
import { appendFileSync } from 'node:fs';

/** Gives the function that writes a line into `file`. Without a file, it writes nothing. */
export function openReport(file) {
  if (file === undefined) {
    return () => {};
  }
  return (text) => {
    try {
      appendFileSync(file, `${new Date().toISOString()}  ${text}\n`);
    } catch {
      // A report that cannot be written is no reason to stop the app.
    }
  };
}

/** Write what happens to `window`, and why the program ends. */
export function reportWindow(window, app, report) {
  for (const event of ['show', 'resized', 'minimize', 'restore', 'focus', 'blur', 'close', 'closed']) {
    window.on(event, () => {
      report(`Window: ${event}`);
    });
  }
  app.on('before-quit', () => {
    report('The app was asked to quit.');
  });
  app.on('quit', (_event, code) => {
    report(`The app quit with code ${code}.`);
  });
}

/** Write a mistake in the host's own code, which would otherwise end the program with a dialog or in silence. */
export function reportMistakes(report) {
  process.on('uncaughtException', (error) => {
    report(`An error in the desktop host: ${error?.stack ?? error}`);
    console.error(error);
  });
  process.on('unhandledRejection', (reason) => {
    report(`An unhandled rejection in the desktop host: ${reason?.stack ?? reason}`);
    console.error(reason);
  });
}
