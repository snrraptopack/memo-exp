/** The standalone CLI's build record, native launch and shutdown. */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'bun:test';
import { waitFor } from '../../../../test-support/helpers';
import { parseArguments, run } from './cli';
import { readBuiltServer, writeBuiltServer } from './start';

const cli = join(import.meta.dir, 'cli.ts');
const project = resolve(import.meta.dir, '../..');
let root: string | undefined;
let child: ChildProcess | undefined;

afterEach(async () => {
  if (child?.exitCode === null && child.signalCode === null) {
    const stopped = new Promise<void>(done => child!.once('exit', () => done()));
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
    } else {
      child.kill('SIGKILL');
    }
    await stopped;
  }
  child = undefined;
  if (root !== undefined) {
    await rm(root, { recursive: true, force: true });
    root = undefined;
  }
});

it('parses standalone start options without a client entry', () => {
  expect(parseArguments(['start', '--root', 'fixtures', '--port', '0'], project))
    .toEqual({ name: 'start', root: join(project, 'fixtures'), port: 0 });
  expect(parseArguments(['start', '--port', '65536'], project)).toContain('--port must be an integer');
  expect(parseArguments(['start', '--port'], project)).toContain('unknown or incomplete option: --port');
});

it('rejects a missing build and a build for another runtime', async () => {
  root = await mkdtemp(join(project, '.start-test-'));
  const command = parseArguments(['start'], root);
  if (typeof command === 'string') {
    throw new Error(command);
  }
  const messages: string[] = [];
  expect(await run(command, line => messages.push(line))).toBe(1);
  expect(messages[0]).toContain('[AW-P008]');
  const entry = join(root, 'server.js');
  await writeFile(entry, '');
  await writeBuiltServer(root, 'bun', entry);
  await expect(readBuiltServer(root, 'node')).rejects.toThrow("The last build targeted 'bun'");
});

it.each(['bun', 'node'] as const)('starts the standalone %s build and drains a request on repeated shutdown', async (runtime) => {
  root = await mkdtemp(join(project, '.start-test-'));
  await writeFile(join(root, 'App.tsx'), `export function App() { return <main>Standalone build</main>; }`);
  await writeFile(join(root, 'server.ts'), `
    import { writeFileSync } from 'node:fs';
    import { createDefine, serve } from '@auwla/server';
    import { App } from './App';

    const app = serve({ define: createDefine(), port: Number(process.env.AUWLA_TEST_APP_PORT) });
    app.ssr(App);
    app.get('/slow', async () => {
      console.log('slow request is running');
      setTimeout(() => {
        process.emit('SIGINT');
        process.emit('SIGTERM');
      }, 300);
      await new Promise(done => setTimeout(done, 700));
      return new Response('slow request finished');
    });
    export default app;
    export function dispose() { writeFileSync('disposed.txt', 'disposed'); }
  `);
  const command = parseArguments(['build', 'App.tsx', '--out', 'build', '--server', 'server.ts', '--runtime', runtime], root);
  if (typeof command === 'string') {
    throw new Error(command);
  }
  const messages: string[] = [];
  expect(await run(command, line => messages.push(line)), messages.join('\n')).toBe(0);
  expect(await readBuiltServer(root, runtime)).toEqual({ runtime, entry: join(root, 'build/server.js') });

  // Bun exercises the server's configured port. Node needs --port to override its invalid port.
  const args = runtime === 'bun' ? [] : ['--port', '0'];
  child = spawn('bun', [cli, 'start', '--root', root, ...args], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
    env: { ...process.env, PORT: '65536', AUWLA_TEST_APP_PORT: runtime === 'bun' ? '0' : '65536' },
  });
  let output = '';
  let errors = '';
  child.stdout!.on('data', data => { output += String(data); });
  child.stderr!.on('data', data => { errors += String(data); });
  const exited = new Promise<number | null>(done => child!.once('exit', done));
  let origin = '';
  await waitFor(() => {
    const url = /Auwla \([^)]+\): (http[^\s]+)/.exec(output)?.[1];
    expect(url, output + errors).toBeDefined();
    origin = url!;
    // Two programs start here, the launcher and the server: a busy computer needs seconds for them.
  }, 10_000);
  const slow = fetch(new URL('/slow', origin)).then(response => response.text());
  await waitFor(() => expect(output).toContain('slow request is running'));

  // The parent asks the launcher to stop the same way the Vite launcher does after Ctrl+C.
  child.disconnect();
  expect(await slow).toBe('slow request finished');
  expect(await exited, errors).toBe(0);
  expect(await readFile(join(root, 'disposed.txt'), 'utf8')).toBe('disposed');
}, 30_000);
