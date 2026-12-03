/** `SETUP_ERRORS` (`setup-errors.ts`): each mistake in setting up a project, as the tools report it. */
import { describe, expect, it } from 'bun:test';
import { SETUP_ERRORS } from './setup-errors';

describe('setup errors', () => {
  it.each([
    [SETUP_ERRORS.emptyClientEntry(), 'The `clientEntry` option of `auwla()` is empty (vite.config.ts)', 'AW-P002'],
    [SETUP_ERRORS.cloudflareWithoutServer(), "`cloudflare()` is used without `auwla({ serverEntry, runtime: 'cloudflare' })` (vite.config.ts)", 'AW-P003'],
    [SETUP_ERRORS.developmentWithoutServer(), 'The development server is started for an app whose `auwla()` has no `serverEntry` (vite.config.ts)', 'AW-P003'],
    [SETUP_ERRORS.typesWithoutPlugin(), '`auwla types` found no `auwla()` plugin in the Vite config (vite.config.ts)', 'AW-P003'],
    [SETUP_ERRORS.serverBuildWithoutServer(), 'A server build is asked of an app with no `server` option (the Bun build options)', 'AW-P003'],
    [SETUP_ERRORS.cloudflareWithoutNode(), "The Worker's config turns off Node compatibility (`no_nodejs_compat`) (the Wrangler config)", 'AW-P004'],
    [SETUP_ERRORS.runtimeMissing('bun'), "The runtime 'bun' the app runs on can't be started (vite.config.ts)", 'AW-P005'],
    [SETUP_ERRORS.serverEntryWithoutLauncher(), 'The server entry is loaded without the development server (the server entry)', 'AW-P006'],
    [SETUP_ERRORS.buildRequired(), '`auwla start` could not find a server build (.auwla/start.json)', 'AW-P008'],
    [SETUP_ERRORS.buildRequired('node', 'bun'), "`auwla start` could not find a 'node' server build (.auwla/start.json)", 'AW-P008'],
    [SETUP_ERRORS.wranglerRequired(), '`auwla start` could not find Wrangler (package.json)', 'AW-P009'],
  ])('%#: say what, where, why and how to fix', (error, first, code) => {
    const lines = error.message.split('\n');
    expect(lines[0]).toBe(`auwla: ${first}`);
    expect(lines[2]).toStartWith('Why: ');
    expect(lines[3]).toStartWith('Fix: ');
    expect(lines.at(-1)).toBe(`[${code}] docs-next/reference/errors.md#${code.toLowerCase()}`);
    expect(error.code).toBe(code);
  });
});
