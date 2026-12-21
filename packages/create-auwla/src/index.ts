#!/usr/bin/env node
/**
 * `auwla-create [folder] [options]`: asks what it needs that the options don't say, writes
 * the project (`create.ts`), then installs its dependencies and starts a git repository if the
 * person agrees. Without a terminal to ask in, it takes the defaults.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { stdin } from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createProject, hasServer, UNIVERSAL_RUNTIMES, type PackageManager, type Runtime, type Template } from './create';
import { select, text, type Option } from './prompts';

const USAGE = `Usage: auwla-create [folder] [options]

Options:
  --template browser|fullstack|universal|universal-fullstack
                                                         A browser-only app, or one with a server;
                                                         universal ones run on the desktop and phones too
  --runtime bun|node|cloudflare|vercel-bun|vercel-node   Where a full-stack app's server runs (or "vercel");
                                                         bun or node for a universal one
  --install / --no-install                               Install the dependencies (default: yes)
  --git / --no-git                                       Start a git repository (default: yes)
  --yes, -y                                              Take the defaults for anything not given
  --help, -h                                             Show this help`;

const TEMPLATES: readonly Template[] = ['browser', 'fullstack', 'universal', 'universal-fullstack'];
const RUNTIMES: readonly Runtime[] = ['bun', 'node', 'cloudflare', 'vercel-bun', 'vercel-node'];

/** A mistake in the command: printed as one line and the usage, not as a stack. */
class UsageError extends Error {}

/** The package manager that ran this, from the user agent npm, Bun, pnpm and Yarn set. */
function packageManager(): PackageManager {
  const agent = process.env.npm_config_user_agent ?? '';
  for (const name of ['bun', 'pnpm', 'yarn'] as const) if (agent.startsWith(`${name}/`)) return name;
  return 'npm';
}

function choice<T extends string>(value: string | undefined, allowed: readonly T[], option: string): T | undefined {
  if (value === undefined) return undefined;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new UsageError(`auwla: --${option} must be ${allowed.join(', ')}; got "${value}".`);
}

const TEMPLATE_OPTIONS: readonly Option<Template>[] = [
  { value: 'fullstack', label: 'Full-stack', hint: 'server rendering, server functions, live data' },
  { value: 'browser', label: 'Browser only', hint: 'static files, no server' },
  { value: 'universal-fullstack', label: 'Universal full-stack', hint: 'browser, desktop and phone, with a server' },
  { value: 'universal', label: 'Universal', hint: 'browser, desktop and phone, no server' },
];

const RUNTIME_OPTIONS: readonly Option<Runtime>[] = [
  { value: 'node', label: 'Node', hint: 'node dist/server.js, Node 24.11 or later' },
  { value: 'bun', label: 'Bun', hint: 'bun dist/server.js' },
  { value: 'cloudflare', label: 'Cloudflare Workers', hint: 'KV, typed bindings, cf deploy' },
  { value: 'vercel-bun', label: 'Vercel (Bun)', hint: '.vercel/output, vercel deploy --prebuilt' },
  { value: 'vercel-node', label: 'Vercel (Node 24)', hint: '.vercel/output, vercel deploy --prebuilt' },
];

const YES_NO: readonly Option<boolean>[] = [{ value: true, label: 'Yes' }, { value: false, label: 'No' }];

/** Menus in the terminal, or the defaults when there is none or `--yes` was given. */
function questions(ask: boolean) {
  return {
    async text(question: string, fallback: string): Promise<string> {
      return ask ? await text(question, fallback) : fallback;
    },
    async pick<T>(question: string, options: readonly Option<T>[], fallback: T): Promise<T> {
      if (!ask) return fallback;
      return await select(question, options, Math.max(0, options.findIndex(option => option.value === fallback)));
    },
    async confirm(question: string): Promise<boolean> {
      return ask ? await select(question, YES_NO) : true;
    },
  };
}

/** Runs a command in the project, showing its output. False if it failed or isn't installed. */
function run(command: string, args: readonly string[], cwd: string): boolean {
  // Package managers are `.cmd` scripts on Windows, which only a shell runs.
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  return result.error === undefined && result.status === 0;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: {
      template: { type: 'string' },
      runtime: { type: 'string' },
      install: { type: 'boolean' },
      git: { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  if (positionals.length > 1) throw new UsageError(`auwla: give one folder; got ${positionals.join(', ')}.`);

  const manager = packageManager();
  const ask = values.yes !== true && stdin.isTTY === true;
  const prompt = questions(ask);
  const directory = positionals[0] ?? await prompt.text('Project folder:', 'auwla-app');
  const template = choice(values.template, TEMPLATES, 'template')
    ?? await prompt.pick<Template>('What kind of app?', TEMPLATE_OPTIONS, 'fullstack');
  const runtimeInput = values.runtime === 'vercel' ? (manager === 'bun' ? 'vercel-bun' : 'vercel-node') : values.runtime;
  // A universal full-stack app's server runs on the PC beside the desktop app, so on Bun or Node.
  const runtimes = template === 'universal-fullstack' ? UNIVERSAL_RUNTIMES : RUNTIMES;
  const runtimeOptions = RUNTIME_OPTIONS.filter(option => runtimes.includes(option.value));
  const runtime = !hasServer(template) ? 'node' : choice(runtimeInput, runtimes, 'runtime')
    ?? await prompt.pick<Runtime>('Where will the server run?', runtimeOptions, manager === 'bun' ? 'bun' : 'node');
  const install = values.install ?? await prompt.confirm(`Install dependencies with ${manager}?`);
  const git = values.git ?? await prompt.confirm('Start a git repository?');

  const versions = JSON.parse(readFileSync(new URL('./versions.json', import.meta.url), 'utf8')) as Record<string, string>;
  await createProject(fileURLToPath(new URL('../templates', import.meta.url)), {
    directory, template, runtime, packageManager: manager, versions,
  });
  const folder = relative(process.cwd(), directory) || '.';
  console.log(`\nCreated ${folder}: ${describe(template, runtime)}.`);

  const steps: string[] = [];
  if (folder !== '.') steps.push(`cd ${folder}`);
  if (install && run(manager, ['install'], directory)) {
    if (runtime === 'cloudflare' && template === 'fullstack' && !run(manager, ['run', 'cf-typegen'], directory)) {
      steps.push(`${manager} run cf-typegen`);
    }
  } else {
    if (install) console.log(`\n${manager} install failed; run it yourself.`);
    steps.push(`${manager} install`);
    if (runtime === 'cloudflare' && template === 'fullstack') steps.push(`${manager} run cf-typegen`);
  }
  if (git && !run('git', ['init', '--quiet'], directory)) console.log('\ngit init failed or git is not installed; the folder is not a repository.');
  steps.push(`${manager} run dev`);
  console.log(`\nNext:\n${steps.map(step => `  ${step}`).join('\n')}\n`);
  if (template === 'universal' || template === 'universal-fullstack') {
    console.log(`Open it in a desktop window with \`${manager} run desktop\`, or on a phone with \`${manager} run phone\`.\n`);
  }
}

/** What was created, for the line after it is written. */
function describe(template: Template, runtime: Runtime): string {
  switch (template) {
    case 'browser':
      return 'a browser-only app';
    case 'fullstack':
      return `a full-stack app on ${runtime}`;
    case 'universal':
      return 'a universal app, for the browser, the desktop and phones';
    case 'universal-fullstack':
      return `a universal full-stack app, with its server on ${runtime}`;
  }
}

/** A wrong option, as `parseArgs` reports it (`ERR_PARSE_ARGS_UNKNOWN_OPTION` and the like). */
function isArgumentError(error: unknown): error is Error {
  return error instanceof Error && String((error as { code?: unknown }).code).startsWith('ERR_PARSE_ARGS');
}

await main().catch((error: unknown) => {
  const usage = error instanceof UsageError || isArgumentError(error);
  // Anything else is a bug here, not a mistake in the command: let it show its stack.
  if (!usage && !(error instanceof Error && error.message.startsWith('auwla:'))) throw error;
  console.error((error as Error).message);
  if (usage) console.error(`\n${USAGE}`);
  process.exitCode = 1;
});
