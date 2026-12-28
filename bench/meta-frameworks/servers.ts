/** Builds each app, starts its production server and puts load on it, for `run.ts` and `pages.ts`. */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import type { LoadRequest, LoadResult } from '../server/load';
import type { App, Runtime } from './apps';

const HERE = import.meta.dirname;

export const folderOf = (app: App) => join(HERE, 'apps', app.name);

export const versionOf = (app: App) => app.package === undefined
  ? 'this repository'
  : (JSON.parse(readFileSync(join(folderOf(app), 'node_modules', app.package, 'package.json'), 'utf8')) as { version: string }).version;

export const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)]!;

/** What every command of a framework is run with. */
export const QUIET = { NEXT_TELEMETRY_DISABLED: '1', NUXT_TELEMETRY_DISABLED: '1' };

export async function run(command: readonly string[], cwd: string, env: Readonly<Record<string, string>> = {}): Promise<void> {
  const child = Bun.spawn([...command], {
    cwd, stdout: 'pipe', stderr: 'pipe',
    env: { ...process.env, NODE_ENV: 'production', ...QUIET, ...env },
  });
  const [out, error] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (await child.exited !== 0) throw new Error(`${command.join(' ')} failed in ${cwd}\n${out}\n${error}`);
}

/** Puts the shared work into the app, and installs what it needs. */
export async function prepare(app: App): Promise<void> {
  const folder = folderOf(app);
  const work = join(folder, app.work);
  mkdirSync(dirname(work), { recursive: true });
  copyFileSync(join(HERE, 'work.ts'), work);
  // Auwla's packages are this repository's own, built already (`README.md`).
  if (app.package !== undefined) await run([process.execPath, 'install', '--frozen-lockfile'], folder, { NODE_ENV: 'development' });
}

/** Builds it for one runtime, and answers how many milliseconds its command took. */
export async function build(app: App, runtime: Runtime): Promise<number> {
  const folder = folderOf(app);
  const started = performance.now();
  await run(['node', ...app.build], folder, app.buildEnv?.(runtime));
  const took = performance.now() - started;
  if (app.output !== undefined) {
    const kept = join(folder, 'out', runtime);
    rmSync(kept, { recursive: true, force: true });
    mkdirSync(join(folder, 'out'), { recursive: true });
    renameSync(join(folder, app.output), kept);
  }
  return took;
}

/** One core for the server and another for the load, where the system can say so (Linux). */
export const pinned = process.platform === 'linux' && cpus().length > 1 && Bun.which('taskset') !== null;
const onCore = (core: number, command: readonly string[]) => (pinned ? ['taskset', '-c', String(core), ...command] : [...command]);

const firstPort = process.argv.find((argument) => argument.startsWith('--port='))?.slice('--port='.length);
let lastPort = Number(firstPort ?? 4300);
export const nextPort = () => ++lastPort;

export interface Running { readonly origin: string; readonly port: number; readonly pid: number; stop(): Promise<void> }

export async function start(app: App, runtime: Runtime): Promise<Running> {
  const port = nextPort();
  const origin = `http://127.0.0.1:${port}`;
  const cwd = app.output === undefined ? folderOf(app) : join(folderOf(app), 'out', runtime);
  if (!existsSync(cwd)) throw new Error(`${app.name} isn't built for ${runtime}: run without --no-build`);
  // `--bun`: a command that says it is for Node runs on Bun all the same.
  const command = runtime === 'node' ? ['node', ...app.start] : [process.execPath, '--bun', ...app.start];
  const child = Bun.spawn(onCore(0, command), {
    cwd, stdout: 'ignore', stderr: 'inherit',
    env: { ...process.env, NODE_ENV: 'production', ...QUIET, PORT: String(port), HOST: '127.0.0.1', ORIGIN: origin },
  });
  const stop = async () => {
    // Asked first: one that has a process of its own started stops that too.
    child.kill('SIGTERM');
    const ended = await Promise.race([child.exited.then(() => true), Bun.sleep(3000).then(() => false)]);
    if (!ended) child.kill('SIGKILL');
    await child.exited;
  };
  for (let attempt = 0; attempt < 300; attempt++) {
    const answer = await fetch(`${origin}/api/json`).catch(() => undefined);
    if (answer?.ok) return { origin, port, pid: child.pid, stop };
    if (child.exitCode !== null) break;
    await Bun.sleep(100);
  }
  await stop();
  throw new Error(`${app.name} did not start on ${runtime}`);
}

export interface LoadSettings { readonly connections: number; readonly seconds: number; readonly warmup: number }

export async function load(port: number, request: LoadRequest, settings: LoadSettings): Promise<LoadResult> {
  const input = JSON.stringify({ port, request, ...settings });
  const child = Bun.spawn(onCore(1, [process.execPath, join(HERE, '../server/load.ts'), input]), { stdout: 'pipe', stderr: 'inherit' });
  const result = JSON.parse(await new Response(child.stdout).text()) as LoadResult;
  if (result.failures > 0) throw new Error(`${result.failures} requests failed: ${request.method} ${request.path}`);
  return result;
}
