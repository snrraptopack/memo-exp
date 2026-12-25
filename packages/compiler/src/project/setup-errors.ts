/**
 * Mistakes in how a project is set up: the options given to the build tools, and how they are run.
 * Each is a `CompileError` in the shape of every compiler message (`core/diagnostics.ts`), placed at
 * the config file the fix goes in. The tools (Vite, Bun, the command line) throw these, so the
 * wording lives here once, as the compiler's other messages do (`wiki/rules.md`, rule 17).
 */
import { CompileError } from '../core/diagnostics';

const VITE_CONFIG = 'vite.config.ts';
const BUN_OPTIONS = 'the Bun build options';

/** Each tool's name for the browser entry's option, and the file its options are written in. */
const CLIENT_ENTRY = {
  vite: { option: 'clientEntry', where: VITE_CONFIG },
  bun: { option: 'client', where: BUN_OPTIONS },
} as const;

type ClientEntryTool = keyof typeof CLIENT_ENTRY;

export const SETUP_ERRORS = {
  /** `auwla({ clientEntry: '' })`, or `auwla()` without it (AW-P002). */
  emptyClientEntry: (tool: ClientEntryTool = 'vite', missing = false): CompileError => {
    const { option, where } = CLIENT_ENTRY[tool];
    return new CompileError({
      what: missing ? `\`auwla()\` has no \`${option}\` option` : `The \`${option}\` option of \`auwla()\` is empty`,
      why: 'The browser build starts from the client entry and follows its imports, so it needs that file\'s path.',
      fix: `Set \`${option}\` to the file that mounts your app, relative to the project.`,
      example: { before: missing ? 'auwla()' : `auwla({ ${option}: '' })`, after: `auwla({ ${option}: 'src/main.tsx' })` },
      code: 'AW-P002',
    }, where);
  },

  /** `cloudflare()` without a Cloudflare `auwla()` (AW-P003). */
  cloudflareWithoutServer: (): CompileError => new CompileError({
    what: '`cloudflare()` is used without `auwla({ serverEntry, runtime: \'cloudflare\' })`',
    why: '`cloudflare()` runs the app\'s server in a Worker, so it needs the server entry, and `auwla()` has to build for Cloudflare.',
    fix: 'Give `auwla()` a `serverEntry` and `runtime: \'cloudflare\'`, next to `cloudflare()`.',
    example: {
      before: "plugins: [auwla({ clientEntry: 'src/main.tsx' }), cloudflare()]",
      after: "plugins: [auwla({ clientEntry: 'src/main.tsx', serverEntry: 'server.ts', runtime: 'cloudflare' }), cloudflare()]",
    },
    code: 'AW-P003',
  }, VITE_CONFIG),

  /** The development launcher for an app without a server (AW-P003). */
  developmentWithoutServer: (): CompileError => new CompileError({
    what: 'The development server is started for an app whose `auwla()` has no `serverEntry`',
    why: 'This launcher runs the app\'s own server next to the browser build, and without a server entry there is no server to run.',
    fix: 'Add `serverEntry` to `auwla()`, or run `vite` directly for an app with no server.',
    example: { before: "auwla({ clientEntry: 'src/main.tsx' })", after: "auwla({ clientEntry: 'src/main.tsx', serverEntry: 'server.ts' })" },
    code: 'AW-P003',
  }, VITE_CONFIG),

  /** `auwla types` in a project whose Vite config has no `auwla()` (AW-P003). */
  typesWithoutPlugin: (): CompileError => new CompileError({
    what: '`auwla types` found no `auwla()` plugin in the Vite config',
    why: 'The types are generated from the app the plugin builds, so the command reads its options from the plugin.',
    fix: 'Add `auwla()` to the `plugins` of the Vite config, or run the command in the folder that has it.',
    example: { before: 'plugins: []', after: "plugins: [auwla({ clientEntry: 'src/main.tsx' })]" },
    code: 'AW-P003',
  }, VITE_CONFIG),

  /** A Bun server build of an app with no `server` option (AW-P003). */
  serverBuildWithoutServer: (): CompileError => new CompileError({
    what: 'A server build is asked of an app with no `server` option',
    why: 'The server build compiles the app\'s server entry and server functions, which the `server` option names.',
    fix: 'Pass `server` to the Bun plugin, or build only the browser code.',
    example: { before: "auwla({ target: 'server' })", after: "auwla({ target: 'server', server: { entry: 'server.ts' } })" },
    code: 'AW-P003',
  }, BUN_OPTIONS),

  /** A Wrangler config with `no_nodejs_compat` (AW-P004). */
  cloudflareWithoutNode: (format: 'wrangler' | 'cf' = 'wrangler'): CompileError => new CompileError({
    what: 'The Worker\'s config turns off Node compatibility (`no_nodejs_compat`)',
    why: 'The server keeps each request\'s context with `AsyncLocalStorage`, which a Worker has only with Node compatibility.',
    fix: `Remove \`no_nodejs_compat\` from the Worker's \`${format === 'cf' ? 'compatibilityFlags' : 'compatibility_flags'}\`.`,
    example: format === 'cf'
      ? { before: 'compatibilityFlags: ["no_nodejs_compat"]', after: 'compatibilityFlags: []' }
      : { before: 'compatibility_flags: ["no_nodejs_compat"]', after: 'compatibility_flags: []' },
    code: 'AW-P004',
  }, format === 'cf' ? 'cloudflare.config.ts' : 'the Wrangler config'),

  /** The runtime the app runs on isn't installed (AW-P005). */
  runtimeMissing: (runtime: string): CompileError => new CompileError({
    what: `The runtime '${runtime}' the app runs on can't be started`,
    why: `Auwla runs the app's server with ${runtime}, and it wasn't found on this machine.`,
    fix: `Install ${runtime} and make sure your terminal finds it (\`${runtime} --version\`), or set \`runtime\` in \`auwla()\` to one you have.`,
    code: 'AW-P005',
  }, VITE_CONFIG),

  /** The server entry imported without the development launcher (AW-P006). */
  serverEntryWithoutLauncher: (): CompileError => new CompileError({
    what: 'The server entry is loaded without the development server',
    why: 'In development the server entry gets its pages from the running development server, so it can\'t be started on its own.',
    fix: 'Start development with `auwla dev`, which starts both. To run the server alone, build the app first and run the build.',
    code: 'AW-P006',
  }, 'the server entry'),

  /** The build loads more JavaScript than its budget allows (AW-P007, `report.ts`). */
  overBudget: (over: readonly string[], where: string): CompileError => new CompileError({
    what: `The build loads more JavaScript than its budget allows: ${over.join('; ')}`,
    why: 'The budget is what a visitor may download before a page works, gzipped. The build stops so a change that grows it is noticed.',
    fix: 'See what grew in the build report (.auwla/build-report.json): a new package, or a large module the first page now imports. Load it with the route that needs it, or raise the budget if the growth is wanted.',
    example: { before: "budget: { initial: '40 kB' }", after: "budget: { initial: '45 kB' }" },
    code: 'AW-P007',
  }, where),

  /** A budget size that isn't a size (AW-P007). */
  unreadableBudget: (name: string, size: string, where: string): CompileError => new CompileError({
    what: `The budget's ${name} size '${size}' can't be read`,
    why: 'A budget size is a number of bytes, or a number with a unit: B, kB, KiB, MB or MiB.',
    fix: `Write ${name} as bytes or with a unit.`,
    example: { before: "budget: { initial: '40k' }", after: "budget: { initial: '40 kB' }" },
    code: 'AW-P007',
  }, where),

  buildRequired: (runtime?: string, built?: string): CompileError => new CompileError({
    what: runtime === undefined ? '`auwla start` could not find a server build' : `\`auwla start\` could not find a '${runtime}' server build`,
    why: built === undefined ? 'Start needs the server entry recorded by a successful build.' : `The last build targeted '${built}', which has a different server entry.`,
    fix: 'Run `auwla build` with the current project configuration, then run `auwla start`.',
    code: 'AW-P008',
  }, '.auwla/start.json'),

  wranglerRequired: (): CompileError => new CompileError({
    what: '`auwla start` could not find Wrangler',
    why: 'A built Cloudflare Worker needs the local Workers runtime to run.',
    fix: 'Install `wrangler` in the project and run `auwla start` again.',
    code: 'AW-P009',
  }, 'package.json'),

  cloudflarePluginVersion: (modern: boolean): CompileError => new CompileError({
    what: modern ? 'The Cloudflare Vite plugin does not support cloudflare.config.ts' : 'Cloudflare Vite plugin v2 could not find cloudflare.config.ts',
    why: 'The Cloudflare Vite plugin must match the project configuration format.',
    fix: modern ? 'Install @cloudflare/vite-plugin v2.' : 'Use @cloudflare/vite-plugin v1 with Wrangler or migrate the project to cloudflare.config.ts.',
    code: 'AW-P010',
  }, 'package.json'),

  deployTargetMissing: (): CompileError => new CompileError({
    what: '`auwla deploy` could not tell which host to deploy to',
    why: 'No deploy target was passed with `--target`, and the project has no Cloudflare or Vercel runtime or config file.',
    fix: 'Pass `--target cloudflare` or `--target vercel`, or set `runtime` in `auwla()` in `vite.config.ts`.',
    example: { before: 'auwla deploy', after: 'auwla deploy --target cloudflare' },
    code: 'AW-P011',
  }, VITE_CONFIG),

  deployCliMissing: (cli: string, installHint: string): CompileError => new CompileError({
    what: `\`auwla deploy\` could not find the '${cli}' CLI`,
    why: `Auwla delegates the final upload to ${cli}, and it was not found in the project or on PATH.`,
    fix: `Install it (${installHint}) and run \`auwla deploy\` again.`,
    code: 'AW-P012',
  }, 'package.json'),

  deployBuildMissing: (target: string, expectedPath: string): CompileError => new CompileError({
    what: `\`auwla deploy\` could not find the built output for '${target}'`,
    why: 'Deploying with `--skip-build` requires an existing production build for the selected target.',
    fix: 'Run `auwla deploy` without `--skip-build`, or run `auwla build` first.',
    code: 'AW-P013',
  }, expectedPath),
} as const;

/**
 * The browser entry a tool's `auwla()` was given, or AW-P002. Options come from a config file that
 * nothing type-checks when the tool loads it, so `auwla()` with no options, or without the entry,
 * reaches here as `undefined` and is answered with the error rather than a `TypeError`.
 */
export function requireClientEntry(options: object | undefined, tool: ClientEntryTool): string {
  const entry: unknown = (options as Record<string, unknown> | undefined)?.[CLIENT_ENTRY[tool].option];
  if (typeof entry !== 'string') throw SETUP_ERRORS.emptyClientEntry(tool, true);
  if (entry.trim() === '') throw SETUP_ERRORS.emptyClientEntry(tool);
  return entry;
}
