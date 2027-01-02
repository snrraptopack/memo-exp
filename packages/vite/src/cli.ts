#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { InlineConfig, PluginOption } from 'vite';
import type { FullstackPluginApi } from './fullstack';

async function applicationPlugin(options: PluginOption[]): Promise<FullstackPluginApi | undefined> {
  for (const option of options) {
    const plugin = await option;
    if (Array.isArray(plugin)) {
      const api = await applicationPlugin(plugin);
      if (api) return api;
    } else if (plugin && plugin.name === 'auwla' && 'api' in plugin) {
      return plugin.api as FullstackPluginApi;
    }
  }
  return undefined;
}

/** Transfer execution without changing the user's arguments or working directory. */
async function launchHost(runtime: 'bun' | 'node', runtimeChild = true, script = process.argv[1]!, start = false): Promise<void> {
  const executable = runtime === 'node' && !process.versions.bun ? process.execPath : runtime;
  const args = process.argv.slice(2);
  if (runtimeChild && !args.includes('--runtime-child')) args.push('--runtime-child');
  if (start) {
    const { runStartChild } = await import('@auwla/compiler');
    process.exitCode = await runStartChild(executable, [script, ...args], process.cwd());
    return;
  }
  await new Promise<void>((done, reject) => {
    const child = spawn(executable, [script, ...args], {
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
      // Imported when needed, as the rest of this command imports the compiler.
      void import('@auwla/compiler').then(({ SETUP_ERRORS }) => {
        reject(Object.assign(SETUP_ERRORS.runtimeMissing(runtime), { cause: error }));
      }, reject);
    });
    child.once('exit', (code, signal) => {
      release();
      process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 143);
      done();
    });
  });
}

const USAGE = 'Usage: auwla [dev|build|start|check|deploy|types|package|desktop|phone|android|ios|push-keys] [--config path] [--root path] [--port number] [--target cloudflare|vercel] [--prod] [--skip-build] [--ip address] [--log-network] [--server url] [--release] [--watch]';

/** A mistake in the command itself: printed as one line and the usage, not as a crash with a stack. */
class UsageError extends Error {}

/**
 * What stopped `auwla desktop`, `auwla phone`, `auwla android` or `auwla ios`, such as a missing Android SDK.
 * The message says what to do about it, so it is printed without a stack.
 */
class NativeCommandError extends Error {}

/** Run a native command, and mark the errors it words for the person (`auwla: …`) as such. */
async function nativeCommand<T>(command: () => Promise<T>): Promise<T> {
  try {
    return await command();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('auwla: ')) {
      throw new NativeCommandError(error.message, { cause: error });
    }
    throw error;
  }
}

function readArguments() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        config: { type: 'string' }, root: { type: 'string' }, port: { type: 'string' },
        target: { type: 'string' }, prod: { type: 'boolean' }, 'skip-build': { type: 'boolean' },
        // `auwla phone`: the PC's address the phone reaches, and logging its network.
        ip: { type: 'string' }, 'log-network': { type: 'boolean' },
        // `auwla android`, `auwla ios` and `auwla desktop`: the app's deployed server. The first and the last: one for other people.
        server: { type: 'string' }, release: { type: 'boolean' },
        // `auwla android` too: show each change on the phone as it is saved.
        watch: { type: 'boolean' },
        // Private handoff marker, not an application runtime override.
        'runtime-child': { type: 'boolean' },
      },
    });
  } catch (error) {
    // Node's first sentence names the option ("Unknown option '--host'."); its stack tells a user nothing.
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS')) {
      throw new UsageError(`auwla: ${(error as Error).message.split('. ')[0]!.replace(/\.$/, '')}.\n${USAGE}`);
    }
    throw error;
  }
}

/**
 * A path spelled as the file system stores it. Windows can hand out a short form of the same folder
 * (`C:\Users\THEOPH~1\…`, as `%TEMP%` often is, and `npm run` then puts the project's
 * `node_modules\.bin` on PATH in that form). Vite compares paths as text: run that way, this
 * command and the Vite it imports were loaded under one spelling and the project's config under
 * the other, and the dev server answered Vite's own client with the page's HTML, so the page never
 * ran (found by `create-auwla`'s packed test). Elsewhere it also resolves symbolic links.
 */
function canonical(path: string): string {
  const absolute = resolve(path);
  // A path that doesn't exist is left for Vite to report, as before.
  return existsSync(absolute) ? realpathSync.native(absolute) : absolute;
}

/** The address of a page as a person writes it: `/docs`, or `docs`. */
function pagePath(written: string): string {
  // Git Bash takes `/docs` for a file, and hands over `C:/Program Files/Git/docs`.
  if (/^[a-z]:[\\/]/i.test(written)) {
    throw new UsageError('auwla: Git Bash made a file of the address. Write it without the first slash: `auwla check docs/start`, and `auwla check ""` for the first page.');
  }
  return written.startsWith('/') ? written : `/${written}`;
}

async function main(): Promise<void> {
  const { values, positionals } = readArguments();
  const command = positionals[0] ?? 'dev';
  // Node keeps a script's path as it was given, so run by another spelling, this command starts
  // again from its own: one process more, only then.
  const script = process.argv[1];
  if (script !== undefined && existsSync(script) && canonical(script) !== resolve(script)) {
    process.chdir(canonical(process.cwd()));
    await launchHost(process.versions.bun ? 'bun' : 'node', false, canonical(script), command === 'start');
    return;
  }
  // Before anything reads a path; a Bun handoff inherits the corrected working directory.
  process.chdir(canonical(process.cwd()));
  if (values.root !== undefined) values.root = canonical(values.root);
  if (values.config !== undefined) values.config = canonical(values.config);
  const commands = ['dev', 'build', 'start', 'check', 'deploy', 'types', 'package', 'desktop', 'phone', 'android', 'ios', 'push-keys'];
  if (!commands.includes(command) || (positionals.length > 1 && command !== 'check')) {
    throw new UsageError(USAGE);
  }
  if (values.target !== undefined && command !== 'deploy') {
    throw new UsageError('auwla: --target is only valid with `auwla deploy`');
  }
  if ((values.prod || values['skip-build']) && command !== 'deploy') {
    throw new UsageError('auwla: --prod and --skip-build are only valid with `auwla deploy`');
  }
  if (values.ip !== undefined && command !== 'phone') {
    throw new UsageError('auwla: --ip is only valid with `auwla phone`');
  }
  if (values['log-network'] && command !== 'phone' && command !== 'android') {
    throw new UsageError('auwla: --log-network is only valid with `auwla phone` and `auwla android`');
  }
  if (values.server !== undefined && command !== 'android' && command !== 'ios' && command !== 'desktop') {
    throw new UsageError('auwla: --server is only valid with `auwla android`, `auwla ios` and `auwla desktop`');
  }
  if (values.release && command !== 'android' && command !== 'desktop') {
    throw new UsageError('auwla: --release is only valid with `auwla android` and `auwla desktop`');
  }
  if (values.watch && (command !== 'android' || values.release)) {
    throw new UsageError('auwla: --watch is only valid with `auwla android`, and not with --release');
  }
  if (values.server !== undefined && !/^https?:\/\//.test(values.server)) {
    throw new UsageError('auwla: --server must be the server\'s address, such as https://example.com');
  }
  if (values.port !== undefined && (!Number.isInteger(Number(values.port)) || Number(values.port) < 0 || Number(values.port) > 65535)) {
    throw new UsageError('auwla: --port must be an integer between 0 and 65535');
  }
  // Read configuration under Node so Worker tooling never has to initialize in Bun.
  if (process.versions.bun && !values['runtime-child']) {
    await launchHost('node', false, script, command === 'start');
    return;
  }
  if (command === 'push-keys') {
    // The server's pair for `sendPush`. As lines of a file with settings, to add to one: `auwla push-keys >> .env`.
    const { createPushKeys } = await import('@auwla/server/push');
    const { publicKey, privateKey } = await createPushKeys();
    console.log(`PUSH_PUBLIC_KEY=${publicKey}\nPUSH_PRIVATE_KEY=${privateKey}`);
    return;
  }
  if (command === 'package') {
    if (values.port !== undefined) throw new UsageError('auwla: --port is not a package-build option');
    // A package ships its source; the compiler packages it, as its own command line does.
    const { packageLibrary } = await import('@auwla/compiler');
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
    console.log('Auwla: project types generated');
    return;
  }
  if (command === 'check') {
    if (values.port !== undefined) throw new UsageError('auwla: --port is not a check option');
    process.exitCode = await (await import('./check')).checkProject({
      config,
      root: canonical(values.root ?? process.cwd()),
      commandLine: script!,
      configArguments: [
        ...(values.config === undefined ? [] : ['--config', values.config]),
        ...(values.root === undefined ? [] : ['--root', values.root]),
      ],
      paths: positionals.slice(1).map(pagePath),
    });
    return;
  }
  const { createBuilder, createServer, loadConfigFromFile, preview } = await import('vite');
  if (command === 'desktop' || command === 'phone' || command === 'android' || command === 'ios') {
    // An app built with `universal: true`, opened on the desktop or a phone: `@auwla/universal`
    // builds it, starts its server and opens it (`universal.ts`).
    const settings = await loadConfigFromFile({ command: 'build', mode: 'production' }, values.config, values.root);
    const api = await applicationPlugin(settings?.config.plugins ?? []);
    const root = canonical(values.root ?? settings?.config.root ?? process.cwd());
    if (api === undefined || !api.universal) {
      throw new UsageError(`auwla: \`auwla ${command}\` opens an app built for native hosts. Add \`universal: true\` to auwla() in its vite.config.ts.`);
    }
    const { loadUniversalCommands } = await import('./universal');
    const commands = await nativeCommand(() => loadUniversalCommands(root));
    const options = {
      root,
      clientEntry: api.clientEntry,
      ...(api.serverEntry === undefined ? {} : {
        server: { entry: api.serverEntry, ...(api.serverFolder === undefined ? {} : { folder: api.serverFolder }) },
      }),
      // This command line, run again for the app's build and its server (`auwla build`, `auwla start`).
      commandLine: script!,
      configArguments: [
        ...(values.config === undefined ? [] : ['--config', values.config]),
        ...(values.root === undefined ? [] : ['--root', values.root]),
      ],
      ...(values.port === undefined ? {} : { port: Number(values.port) }),
    };
    if (command === 'desktop') {
      process.exitCode = await nativeCommand(() => commands.runDesktop({
        ...options,
        ...(values.server === undefined ? {} : { serverURL: values.server }),
        release: values.release === true,
      }));
    } else if (command === 'ios') {
      process.exitCode = await nativeCommand(() => commands.runIos({
        ...options,
        ...(values.server === undefined ? {} : { serverURL: values.server }),
      }));
    } else if (command === 'android') {
      process.exitCode = await nativeCommand(() => commands.runAndroid({
        ...options,
        ...(values.server === undefined ? {} : { serverURL: values.server }),
        logNetwork: values['log-network'] === true,
        release: values.release === true,
        watch: values.watch === true,
      }));
    } else {
      await nativeCommand(() => commands.runPhone({
        ...options,
        ...(values.ip === undefined ? {} : { ip: values.ip }),
        logNetwork: values['log-network'] === true,
      }));
    }
    return;
  }
  if (command === 'build') {
    await (await createBuilder(config)).buildApp();
    return;
  }
  if (command === 'deploy') {
    if (values.port !== undefined) throw new UsageError('auwla: --port is not a deploy option');
    const settings = await loadConfigFromFile({ command: 'build', mode: 'production' }, values.config, values.root);
    const api = await applicationPlugin(settings?.config.plugins ?? []);
    const root = canonical(values.root ?? settings?.config.root ?? process.cwd());
    const { isDeployTarget, requireDeployTarget, runDeploy } = await import('@auwla/compiler');
    if (values.target !== undefined && !isDeployTarget(values.target)) {
      throw new UsageError(`auwla: --target must be 'cloudflare' or 'vercel'\n${USAGE}`);
    }
    const target = requireDeployTarget(root, values.target, api?.runtime);
    if (!values['skip-build']) {
      await (await createBuilder(config)).buildApp();
    }
    const clientOutDir = settings?.config.environments?.client?.build?.outDir
      ?? settings?.config.build?.outDir
      ?? (api?.serverEntry ? 'dist/client' : 'dist');
    const clientDirectory = resolve(root, clientOutDir);
    const base = settings?.config.base;
    process.exitCode = await runDeploy({
      root,
      target,
      fullstack: Boolean(api?.serverEntry),
      clientDirectory,
      ...(base === undefined ? {} : { base }),
      production: Boolean(values.prod),
    });
    return;
  }
  if (command === 'start') {
    const settings = await loadConfigFromFile({ command: 'build', mode: 'production' }, values.config, values.root);
    const api = await applicationPlugin(settings?.config.plugins ?? []);
    const root = canonical(values.root ?? settings?.config.root ?? process.cwd());
    const port = values.port === undefined ? undefined : Number(values.port);
    if (api?.serverEntry) {
      const { readBuiltServer, startBuiltServer } = await import('@auwla/compiler');
      const build = await readBuiltServer(root, api.runtime);
      if (build.runtime !== 'cloudflare') {
        process.exitCode = await startBuiltServer(root, build, port);
        return;
      }
    }
    // The Cloudflare plugin previews the built Worker under workerd. Vite also serves client-only builds.
    const server = await preview({ ...config, ...(port === undefined ? {} : { preview: { port, strictPort: true } }) });
    const origin = server.resolvedUrls?.local[0];
    if (!origin) {
      await server.close();
      throw new Error('auwla: missing preview address');
    }
    console.log(`Auwla (${api?.serverEntry ? 'cloudflare' : 'browser'}): ${origin}`);
    closeOnSignal(server);
    return;
  }
  const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, values.config, values.root);
  const api = await applicationPlugin(loaded?.config.plugins ?? []);
  const { nativeServerRuntime } = await import('@auwla/compiler');
  const host = api?.serverEntry && nativeServerRuntime(api.runtime) === 'bun' ? 'bun' : 'node';
  const currentHost = process.versions.bun ? 'bun' : 'node';
  if (host !== currentHost) {
    if (values['runtime-child']) throw new Error('auwla: configured runtime changed during launch; restart development');
    await launchHost(host);
    return;
  }
  const server = api?.serverEntry
    ? await (await import('./dev')).createDevServer(config)
    : await createServer(config);
  await ('origin' in server ? Promise.resolve() : server.listen());
  const origin = 'origin' in server ? server.origin : server.resolvedUrls?.local[0];
  if (!origin) { await server.close(); throw new Error('auwla: missing development address'); }
  console.log(`Auwla (${'runtime' in server ? server.runtime : 'browser'}): ${origin}`);
  closeOnSignal(server);
}

function closeOnSignal(server: { close(): Promise<void> }): void {
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
  if (process.send !== undefined) {
    process.on('disconnect', close);
    if (!process.connected) {
      void close();
    }
  }
}

await main().catch((error: unknown) => {
  // A mistake in the project (a `CompileError`: its setup, or a package to publish) already says
  // where and how to fix it, and a stack of the tool's own frames would bury that.
  // So does what stopped a native command.
  if (error instanceof Error && (error.name === 'CompileError' || error instanceof NativeCommandError)) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  // A build that fails keeps its whole report; only a mistake in the command is one line.
  if (!(error instanceof UsageError)) throw error;
  console.error(error.message);
  process.exitCode = 2;
});
