/** `SETUP_ERRORS` (`setup-errors.ts`): each mistake in setting up a project, as the tools report it. */
import { describe, expect, it } from 'bun:test';
import { SETUP_ERRORS, requireClientEntry } from './setup-errors';

describe('setup errors', () => {
  it.each([
    [SETUP_ERRORS.emptyClientEntry(), 'The `clientEntry` option of `auwla()` is empty (vite.config.ts)', 'AW-P002'],
    [SETUP_ERRORS.emptyClientEntry('vite', true), '`auwla()` has no `clientEntry` option (vite.config.ts)', 'AW-P002'],
    [SETUP_ERRORS.emptyClientEntry('bun'), 'The `client` option of `auwla()` is empty (the Bun build options)', 'AW-P002'],
    [SETUP_ERRORS.emptyClientEntry('bun', true), '`auwla()` has no `client` option (the Bun build options)', 'AW-P002'],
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
    [SETUP_ERRORS.deployTargetMissing(), '`auwla deploy` could not tell which host to deploy to (vite.config.ts)', 'AW-P011'],
    [SETUP_ERRORS.deployCliMissing('vercel', 'npm i -g vercel'), "`auwla deploy` could not find the 'vercel' CLI (package.json)", 'AW-P012'],
    [SETUP_ERRORS.deployBuildMissing('vercel', '.vercel/output/config.json'), "`auwla deploy` could not find the built output for 'vercel' (.vercel/output/config.json)", 'AW-P013'],
  ])('%#: say what, where, why and how to fix', (error, first, code) => {
    const lines = error.message.split('\n');
    expect(lines[0]).toBe(`auwla: ${first}`);
    expect(lines[2]).toStartWith('Why: ');
    expect(lines[3]).toStartWith('Fix: ');
    expect(lines.at(-1)).toBe(`[${code}] docs-next/reference/errors.md#${code.toLowerCase()}`);
    expect(error.code).toBe(code);
  });
});

describe('requireClientEntry', () => {
  // A config file is not type-checked when a tool loads it, so these all reach the tool.
  it.each([
    ['no options', undefined, 'vite', '`auwla()` has no `clientEntry` option'],
    ['options without the entry', {}, 'vite', '`auwla()` has no `clientEntry` option'],
    ['an entry that is not a path', { clientEntry: 3 }, 'vite', '`auwla()` has no `clientEntry` option'],
    ['an empty entry', { clientEntry: '  ' }, 'vite', 'The `clientEntry` option of `auwla()` is empty'],
    ['no Bun options', undefined, 'bun', '`auwla()` has no `client` option'],
    ['an empty Bun entry', { client: '' }, 'bun', 'The `client` option of `auwla()` is empty'],
  ] as const)('answers %s with AW-P002', (_case, options, tool, what) => {
    expect(() => requireClientEntry(options, tool)).toThrow(`auwla: ${what}`);
  });

  it('gives the entry back as written', () => {
    expect(requireClientEntry({ clientEntry: 'src/main.tsx' }, 'vite')).toBe('src/main.tsx');
    expect(requireClientEntry({ client: './src/App.auwla' }, 'bun')).toBe('./src/App.auwla');
  });
});
