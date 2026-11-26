#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import type { InlineConfig, PluginOption } from 'vite';
import type { FullstackPluginApi } from './fullstack';

async function applicationPlugin(options: PluginOption[]): Promise<FullstackPluginApi | undefined> {
  for (const option of options) {
    const plugin = await option;
    if (Array.isArray(plugin)) {
      const api = await applicationPlugin(plugin);
      if (api) return api;
    } else if (plugin && plugin.name === 'memoized-dom' && 'api' in plugin) {
      return plugin.api as FullstackPluginApi;
    }
  }
  return undefined;
}

/** Transfer execution without changing the user's arguments or working directory. */
async function launchHost(runtime: 'bun' | 'node', runtimeChild = true): Promise<void> {
  const executable = runtime === 'node' && !process.versions.bun ? process.execPath : runtime;
  await new Promise<void>((done, reject) => {
    const args = process.argv.slice(2);
    if (runtimeChild && !args.includes('--runtime-child')) args.push('--runtime-child');
    const child = spawn(executable, [process.argv[1]!, ...args], {
      stdio: 'inherit', windowsHide: true,
    });
    const interrupt = () => { child.kill('SIGINT'); };
    const terminate = () => { child.kill('SIGTERM'); };
    const release = () => {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', terminate);
    };
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', terminate);
    child.once('error', error => {
      release();
      reject(new Error(`memoized-dom: could not launch ${runtime}; install it and make it available on PATH`, { cause: error }));
    });
    child.once('exit', (code, signal) => {
      release();
      process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 143);
      done();
    });
  });
}

const USAGE = 'Usage: memoized-dom [dev|build|types|package] [--config path] [--root path] [--port number]';

/** A mistake in the command itself: printed as one line and the usage, not as a crash with a stack. */
class UsageError extends Error {}

function readArguments() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        config: { type: 'string' }, root: { type: 'string' }, port: { type: 'string' },
        // Private handoff marker, not an application runtime override.
        'runtime-child': { type: 'boolean' },
      },
    });
  } catch (error) {
    // Node's first sentence names the option ("Unknown option '--host'."); its stack tells a user nothing.
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS')) {
      throw new UsageError(`memoized-dom: ${(error as Error).message.split('. ')[0]!.replace(/\.$/, '')}.\n${USAGE}`);
    }
    throw error;
  }
}

async function main(): Promise<void> {
  const { values, positionals } = readArguments();
  const command = positionals[0] ?? 'dev';
  if (!['dev', 'build', 'types', 'package'].includes(command) || positionals.length > 1) {
    throw new UsageError(USAGE);
  }
  if (values.port !== undefined && (!Number.isInteger(Number(values.port)) || Number(values.port) < 0 || Number(values.port) > 65535)) {
    throw new UsageError('memoized-dom: --port must be an integer between 0 and 65535');
  }
  // Read configuration under Node so Worker tooling never has to initialize in Bun.
  if (process.versions.bun && !values['runtime-child']) {
    await launchHost('node', false);
    return;
  }
  if (command === 'package') {
    if (values.port !== undefined) throw new UsageError('memoized-dom: --port is not a package-build option');
    // A package ships its source; the compiler packages it, as its own command line does.
    const { packageLibrary } = await import('@memoized-dom/compiler');
    await packageLibrary({ ...(values.root === undefined ? {} : { root: values.root }), ...(values.config === undefined ? {} : { config: values.config }) });
    return;
  }
  const config: InlineConfig = {
    configFile: values.config,
    root: values.root,
    ...(values.port === undefined ? {} : { server: { port: Number(values.port) } }),
  };
  if (command === 'types') {
    await (await import('./typegen')).generateProjectTypes(config);
    console.log('Memoized DOM: project types generated');
    return;
  }
  const { createBuilder, createServer, loadConfigFromFile } = await import('vite');
  if (command === 'build') {
    await (await createBuilder(config)).buildApp();
    return;
  }
  const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, values.config, values.root);
  const api = await applicationPlugin(loaded?.config.plugins ?? []);
  const host = api?.serverEntry && api.runtime === 'bun' ? 'bun' : 'node';
  const currentHost = process.versions.bun ? 'bun' : 'node';
  if (host !== currentHost) {
    if (values['runtime-child']) throw new Error('memoized-dom: configured runtime changed during launch; restart development');
    await launchHost(host);
    return;
  }
  const server = api?.serverEntry
    ? await (await import('./dev')).createDevServer(config)
    : await createServer(config);
  await ('origin' in server ? Promise.resolve() : server.listen());
  const origin = 'origin' in server ? server.origin : server.resolvedUrls?.local[0];
  if (!origin) { await server.close(); throw new Error('memoized-dom: missing development address'); }
  console.log(`Memoized DOM (${'runtime' in server ? server.runtime : 'browser'}): ${origin}`);
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await server.close();
    process.exit(0);
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

await main().catch((error: unknown) => {
  // A build that fails keeps its whole report; only a mistake in the command is one line.
  if (!(error instanceof UsageError)) throw error;
  console.error(error.message);
  process.exitCode = 2;
});
