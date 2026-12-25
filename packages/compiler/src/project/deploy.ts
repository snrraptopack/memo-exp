/**
 * One-step deployment for both client-only SPAs and fullstack applications (`wiki/compiler/project.md`,
 * "Deploy"). Lives in the compiler so every CLI and tool runs the same build-artifact packaging and
 * host command (`wiki/rules.md`, rule 17).
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { ServerRuntime } from '../server/delivery';
import {
  CLOUDFLARE_BUILD_OUTPUT, CLOUDFLARE_SPA_CONFIG, usesCloudflareBuildOutput, writeCloudflareStaticOutput,
} from './cloudflare';
import { SETUP_ERRORS } from './setup-errors';
import { readBuiltServer } from './start';
import { writeVercelStaticOutput } from './vercel';

export type DeployTarget = 'cloudflare' | 'vercel';

export interface DeployCommand {
  /** Logical CLI name for error messages (`wrangler`, `cf`, `vercel`). */
  readonly cli: 'wrangler' | 'cf' | 'vercel';
  /** Executable passed to `spawn`. */
  readonly executable: string;
  /** Arguments passed to `spawn`. */
  readonly args: readonly string[];
  /** Whether `spawn` needs shell resolution (for `.cmd` shims on Windows PATH). */
  readonly shell: boolean;
  /** Helpful install command shown when the CLI is not found. */
  readonly installHint: string;
}

export interface DeployOptions {
  readonly root: string;
  readonly target: DeployTarget;
  readonly fullstack: boolean;
  readonly clientDirectory: string;
  readonly base?: string;
  readonly production?: boolean;
  /** Custom Worker name for zero-config Cloudflare SPA deploys. */
  readonly name?: string;
}

const WRANGLER_CONFIG_FILES = ['wrangler.json', 'wrangler.jsonc', 'wrangler.toml'] as const;

export function isDeployTarget(value: string): value is DeployTarget {
  return value === 'cloudflare' || value === 'vercel';
}

/** Detect a deploy target from the configured `runtime` or host config files in `root`. */
export function detectDeployTarget(root: string, runtime?: ServerRuntime): DeployTarget | undefined {
  if (runtime === 'cloudflare') return 'cloudflare';
  if (runtime === 'vercel-bun' || runtime === 'vercel-node') return 'vercel';
  if (usesCloudflareBuildOutput(root) || hasWranglerConfig(root)) return 'cloudflare';
  if (existsSync(resolve(root, 'vercel.json')) || existsSync(resolve(root, '.vercel', 'project.json'))) {
    return 'vercel';
  }
  return undefined;
}

/** Resolve an explicit or detected target, throwing `AW-P011` when none can be inferred. */
export function requireDeployTarget(
  root: string,
  explicit?: string,
  runtime?: ServerRuntime,
): DeployTarget {
  if (explicit !== undefined) {
    if (isDeployTarget(explicit)) return explicit;
    throw SETUP_ERRORS.deployTargetMissing();
  }
  const detected = detectDeployTarget(root, runtime);
  if (detected === undefined) throw SETUP_ERRORS.deployTargetMissing();
  return detected;
}

/** Whether the project already ships its own Wrangler configuration file. */
export function hasWranglerConfig(root: string): boolean {
  return WRANGLER_CONFIG_FILES.some((file) => existsSync(resolve(root, file)));
}

/**
 * Prepare host-specific static deploy output for a client-only SPA (`!fullstack`).
 * Returns the path to the generated config or output directory.
 */
export async function prepareSpaDeployOutput(options: {
  readonly root: string;
  readonly target: DeployTarget;
  readonly clientDirectory: string;
  readonly base?: string;
  readonly name?: string;
}): Promise<string> {
  const { root, target, clientDirectory, base, name } = options;
  if (target === 'vercel') {
    return writeVercelStaticOutput({ root, clientDirectory, ...(base === undefined ? {} : { base }) });
  }
  return writeCloudflareStaticOutput({ root, clientDirectory, ...(name === undefined ? {} : { name }) });
}

/**
 * Build the exact host CLI command for a prepared project (pure plan, tested without spawning).
 */
export async function planDeployCommand(options: DeployOptions): Promise<DeployCommand> {
  const { root, target, fullstack, production = false } = options;
  if (target === 'vercel') {
    const configPath = resolve(root, '.vercel', 'output', 'config.json');
    if (!existsSync(configPath)) {
      throw SETUP_ERRORS.deployBuildMissing('vercel', '.vercel/output/config.json');
    }
    const args = ['deploy', '--prebuilt', ...(production ? ['--prod'] : [])];
    return resolveHostCli(root, 'vercel', args, 'npm i -g vercel');
  }

  if (fullstack) {
    if (usesCloudflareBuildOutput(root)) {
      const outputPath = resolve(root, CLOUDFLARE_BUILD_OUTPUT);
      if (!existsSync(outputPath)) {
        throw SETUP_ERRORS.deployBuildMissing('cloudflare', CLOUDFLARE_BUILD_OUTPUT);
      }
      return resolveHostCli(root, 'cf', ['deploy', '--prebuilt'], 'npm i -D cf');
    }
    const built = await readBuiltServer(root, 'cloudflare');
    return resolveHostCli(root, 'wrangler', ['deploy', '--config', built.entry], 'npm i -D wrangler');
  }

  // Client-only SPA on Cloudflare: respect an authored Wrangler config if present, otherwise use
  // the zero-config Workers Static Assets manifest written by `writeCloudflareStaticOutput`.
  if (hasWranglerConfig(root)) {
    return resolveHostCli(root, 'wrangler', ['deploy'], 'npm i -D wrangler');
  }
  const spaConfig = resolve(root, CLOUDFLARE_SPA_CONFIG);
  if (!existsSync(spaConfig)) {
    throw SETUP_ERRORS.deployBuildMissing('cloudflare', CLOUDFLARE_SPA_CONFIG);
  }
  return resolveHostCli(root, 'wrangler', ['deploy', '--config', spaConfig], 'npm i -D wrangler');
}

/**
 * Prepare SPA artifacts when needed, plan the host CLI invocation, and execute it with inherited
 * stdio. Returns the host CLI's exit code.
 */
export async function runDeploy(options: DeployOptions): Promise<number> {
  if (!options.fullstack) {
    if (options.target === 'vercel' || !hasWranglerConfig(options.root)) {
      await prepareSpaDeployOutput({
        root: options.root,
        target: options.target,
        clientDirectory: options.clientDirectory,
        ...(options.base === undefined ? {} : { base: options.base }),
        ...(options.name === undefined ? {} : { name: options.name }),
      });
    }
  }
  const command = await planDeployCommand(options);
  return spawnDeploy(command, options.root);
}

/** Resolve a local `node_modules` binary first (matching `start.ts`), falling back to PATH. */
function resolveHostCli(
  root: string,
  cli: 'wrangler' | 'cf' | 'vercel',
  args: readonly string[],
  installHint: string,
): DeployCommand {
  const node = process.versions.bun ? 'node' : process.execPath;
  if (cli === 'wrangler') {
    const localJs = tryResolvePackageBin(root, 'wrangler/bin/wrangler.js');
    if (localJs !== null) {
      return { cli, executable: node, args: [localJs, ...args], shell: false, installHint };
    }
  }
  const localBin = resolve(root, 'node_modules', '.bin', process.platform === 'win32' ? `${cli}.cmd` : cli);
  if (existsSync(localBin)) {
    return { cli, executable: localBin, args, shell: process.platform === 'win32', installHint };
  }
  return { cli, executable: cli, args, shell: process.platform === 'win32', installHint };
}

function tryResolvePackageBin(root: string, specifier: string): string | null {
  try {
    const require = createRequire(resolve(root, 'package.json'));
    return require.resolve(specifier);
  } catch {
    return null;
  }
}

function spawnDeploy(command: DeployCommand, root: string): Promise<number> {
  return new Promise((done, reject) => {
    const child = spawn(command.executable, [...command.args], {
      cwd: root,
      stdio: 'inherit',
      shell: command.shell,
      windowsHide: true,
    });
    child.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        reject(Object.assign(SETUP_ERRORS.deployCliMissing(command.cli, command.installHint), { cause: error }));
        return;
      }
      reject(error);
    });
    child.once('exit', (code, signal) => {
      done(code ?? (signal === 'SIGINT' ? 130 : 143));
    });
  });
}
