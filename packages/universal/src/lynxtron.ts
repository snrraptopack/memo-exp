/**
 * Where Lynxtron's command line is, which runs a script in Lynxtron's main process: the desktop
 * host for `auwla desktop` (`hosts/desktop.js`), and the smoke checks.
 *
 * Lynxtron is an optional dependency of this package: a project installs it to open its app on
 * the desktop (`npm install -D @lynx-js/lynxtron`), and builds without it otherwise.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/**
 * Lynxtron's `cli.js`, found from `from` (a file or folder URL or path) the way Node finds
 * packages. Throws a message saying how to install it when it is not there.
 */
export function lynxtronCommandLine(from: string | URL): string {
  const require = createRequire(from);
  let manifest: string;
  try {
    manifest = require.resolve('@lynx-js/lynxtron/package.json');
  } catch {
    throw new Error('auwla: opening an app on the desktop needs Lynxtron. Install it in the project: `npm install -D @lynx-js/lynxtron`.');
  }
  // The package names its command line in its manifest's `bin`.
  const { bin } = require(manifest) as { bin: Record<string, string> };
  return join(dirname(manifest), bin.lynxtron ?? 'cli.js');
}
