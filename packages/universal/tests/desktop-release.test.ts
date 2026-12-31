/** What `auwla desktop --release` packs (`src/desktop/desktop-project.ts`, `src/desktop/desktop-release.ts`). */
import { afterAll, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { nativeSettings } from '../src/build/native-config.ts';
import { hostFiles, writeDesktopProject } from '../src/desktop/desktop-project.ts';
import { releaseTools } from '../src/desktop/desktop-release.ts';
import { packageFile } from '../src/package-folders.ts';

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

function folderWith(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'auwla-desktop-'));
  folders.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

/** An app that was built, and a Lynxtron with a file of each kind. */
function project() {
  const root = folderWith({
    'package.json': '{ "name": "@ama/my-notes", "author": "Ama" }',
    'dist/native/app.bundle': 'the page',
    'dist/native/fonts/Inter.ttf': 'letters',
    'lynxtron/lynxtron.js': 'export const app = 1;',
    'runtime/lynxtron.exe': 'the program',
    'runtime/lynxtron.dll': 'the engine',
    'runtime/lynxtron.dll.lib': 'for a developer of it',
    'runtime/resources/default_app.asar': 'its own page',
  });
  const settings = nativeSettings(root, {
    name: 'My Notes', version: '1.2.0', background: { light: '#ffffff', dark: '#111111' }, desktop: { width: 900, titleBar: 'none' },
  }, undefined);
  const { folder } = writeDesktopProject({
    root, settings, id: 'com.ama.notes', server: 'https://notes.com', page: join(root, 'dist', 'native'),
    lynxtron: { version: '0.0.34', package: join(root, 'lynxtron'), runtime: join(root, 'runtime') },
  });
  return { root, folder, json: (path: string) => JSON.parse(readFileSync(join(folder, path), 'utf8')) as Record<string, unknown> };
}

it('has the page, the host around it, and what the host must know', () => {
  const { folder, json } = project();
  expect(readFileSync(join(folder, 'page', 'app.bundle'), 'utf8')).toBe('the page');
  expect(existsSync(join(folder, 'page', 'fonts', 'Inter.ttf'))).toBe(true);
  expect(json('app.json')).toEqual({
    name: 'my-notes', title: 'My Notes', width: 900, height: 720, titleBar: 'none', background: '#ffffff', darkBackground: '#111111', server: 'https://notes.com',
  });
  expect(json('package.json')).toMatchObject({ name: 'my-notes', productName: 'My Notes', version: '1.2.0', author: 'Ama', type: 'module', main: 'desktop/packed.js' });
  expect(existsSync(join(folder, 'desktop', 'packed.js'))).toBe(true);
});

it('has every file that the host imports, and of packages only Lynxtron, which it brings along', () => {
  const files = hostFiles();
  expect(files).toContain('desktop/app-host.js');
  const packages = files.flatMap((path) => (
    [...readFileSync(packageFile(path), 'utf8').matchAll(/^(?:import|export)\b[^;]*?\bfrom\s+'([^.'][^']*)'/gm)].map(([, from]) => from!)
  ));
  expect([...new Set(packages.filter((from) => !from.startsWith('node:')))]).toEqual(['@lynx-js/lynxtron']);

  // An app that is installed has no `node_modules` above it. This one goes to where Node looks from the host's files.
  const { folder, json } = project();
  expect(json('electron-builder.yml').extraResources).toEqual([{ from: 'modules', to: 'node_modules' }]);
  expect(json('modules/@lynx-js/lynxtron/package.json')).toMatchObject({ type: 'module', exports: './lynxtron.js' });
  expect(readFileSync(join(folder, 'modules', '@lynx-js', 'lynxtron', 'lynxtron.js'), 'utf8')).toBe('export const app = 1;');
});

it('has Lynxtron as the packer takes it, without what only its own developers need', () => {
  const { folder, json } = project();
  expect(readdirSync(join(folder, 'lynxtron')).sort()).toEqual(['electron.exe', 'lynxtron.dll', 'resources']);
  expect(readdirSync(join(folder, 'lynxtron', 'resources'))).toEqual([]);
  expect(json('electron-builder.yml')).toMatchObject({ appId: 'com.ama.notes', productName: 'My Notes', electronDist: 'lynxtron', electronVersion: '0.0.34', asar: false });
});

it('says what to install for it', () => {
  const lynxtron = { 'node_modules/@lynx-js/lynxtron/package.json': '{}' };
  const packer = { 'node_modules/electron-builder/package.json': '{ "exports": {} }' };
  const none = folderWith({ 'package.json': '{}' });
  expect(() => releaseTools(none)).toThrow('Install them in the project: `npm install -D @lynx-js/lynxtron electron-builder`.');
  expect(() => releaseTools(folderWith({ 'package.json': '{}', ...lynxtron }))).toThrow('needs electron-builder. Install it in the project: `npm install -D electron-builder`.');
  const both = folderWith({ 'package.json': '{}', ...lynxtron, ...packer });
  expect(releaseTools(both)).toEqual({ lynxtron: join(both, 'node_modules/@lynx-js/lynxtron'), packer: join(both, 'node_modules/electron-builder/cli.js') });
});
