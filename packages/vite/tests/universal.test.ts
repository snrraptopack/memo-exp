/**
 * `universal: true` loads `@auwla/universal` from the project (`src/universal.ts`). This package
 * does not depend on it, so a project without it gets a message saying what to install.
 */
import { afterAll, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
  expect(typeof commands.setUpAndroid).toBe('function');
});
