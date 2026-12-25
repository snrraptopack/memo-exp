/**
 * `universal: true` loads `@auwla/universal` from the project (`src/universal.ts`). This package
 * does not depend on it, so a project without it gets a message saying what to install.
 */
import { afterAll, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
import auwla from '../src/index';
import { loadUniversal, loadUniversalCommands } from '../src/universal';

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

it('says how to install @auwla/universal when the project has none', async () => {
  // A folder outside the workspace, so no node_modules above it has the package.
  const project = mkdtempSync(join(tmpdir(), 'auwla-no-universal-'));
  folders.push(project);
  writeFileSync(join(project, 'package.json'), '{ "name": "plain" }');

  await expect(loadUniversal(project)).rejects.toThrow('npm install @auwla/universal');
  await expect(loadUniversalCommands(project)).rejects.toThrow('npm install @auwla/universal');
});

it('watches no folder that a native build deletes and writes again', async () => {
  // Inside the workspace, so the project finds `@auwla/universal`. Git ignores every `out` folder.
  const out = resolve(import.meta.dirname, '../../universal/tests/fixtures/out');
  mkdirSync(out, { recursive: true });
  const project = mkdtempSync(join(out, 'watched-'));
  folders.push(project);
  writeFileSync(join(project, 'index.html'), '<div id="app"></div><script type="module" src="/main.ts"></script>');
  writeFileSync(join(project, 'main.ts'), 'export {};');
  const written = ['.auwla/native', '.auwla/native-watch', '.auwla/android', 'dist/native', 'dist/native-desktop'];
  for (const folder of [...written, '.auwla/types']) {
    mkdirSync(join(project, folder), { recursive: true });
    writeFileSync(join(project, folder, 'file.js'), '');
  }

  const server = await createServer({
    root: project,
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, ws: false },
    plugins: [auwla({ clientEntry: 'main.ts', universal: true })],
  });
  try {
    // The folder beside them is there once the watcher has read the project.
    const isWatched = (folder: string): boolean => resolve(project, folder) in server.watcher.getWatched();
    for (let wait = 0; wait < 100 && !isWatched('.auwla/types'); wait++) await Bun.sleep(50);
    expect(isWatched('.auwla/types')).toBe(true);

    // On Windows a watched folder that is deleted reports a change without end.
    expect(written.filter(isWatched)).toEqual([]);
  } finally {
    await server.close();
  }
}, 30_000);

it('loads the web language and the native build, and the native commands', async () => {
  // A project in this workspace finds the package the way an app finds its dependencies.
  const project = resolve(import.meta.dirname, '../../universal/tests/fixtures/todo');

  const integration = await loadUniversal(project);
  expect(typeof integration.buildNative).toBe('function');
  expect(integration.webLanguage).toBeDefined();

  const commands = await loadUniversalCommands(project);
  expect(typeof commands.runDesktop).toBe('function');
  expect(typeof commands.runPhone).toBe('function');
  expect(typeof commands.runAndroid).toBe('function');
});
