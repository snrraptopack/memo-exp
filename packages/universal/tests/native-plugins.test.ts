/** An app's own native code: found as the app is built (`src/build/native-plugins.ts`), and put in its Android project (`src/android/android-plugins.ts`). */
import { afterAll, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkPermissions, checkPluginPermissions, onAndroid, permissionsIn, permissionsInCode, pluginPermissions, writePlugins } from '../src/android/android-plugins.ts';
import { markPlugins, platformFingerprint, pluginLine, pluginNames, usedPlugins, type NativePlugin, type PluginFiles } from '../src/build/native-plugins.ts';

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

const source = (name: string) => `import { hostPlugin } from '@auwla/universal/plugin';\nexport const it = hostPlugin('${name}');\n`;

/** A folder with these files. */
function folderWith(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'auwla-plugins-'));
  folders.push(root);
  for (const [path, text] of Object.entries(files)) write(join(root, path), text);
  return root;
}

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const java = (name: string, className: string) => `package plugins.${name};\n\npublic final class ${className} extends dev.auwla.plugin.Plugin {}\n`;

/** An app with a torch, whose `hostPlugin` stands in `src/plugins/torch/index.ts`. */
const torch = { 'src/plugins/torch/index.ts': source('torch'), 'src/plugins/torch/android/Torch.java': java('torch', 'Torch') };

/** The plugins an app uses, whose finished code is all of its modules at `modules`. */
function pluginsOf(root: string, modules: readonly string[], allowed: readonly string[] = [], importers?: (name: string) => readonly string[]): NativePlugin[] {
  const work = join(root, '.auwla', 'native');
  const found: PluginFiles = new Map();
  const bundled = modules.map((path) => markPlugins(readFileSync(join(root, path), 'utf8'), path.startsWith('node_modules') ? join(root, path) : join(work, path), found)).join('\n');
  return usedPlugins(bundled, found, { root, work, allowed, ...(importers === undefined ? {} : { importers }) });
}

it('marks the name where it stands, and finds it in the finished code', () => {
  const found: PluginFiles = new Map();
  const marked = markPlugins(source('card-reader'), '/app/src/index.ts', found);
  expect(marked).toContain('hostPlugin(\'auwla-plugin:card-reader\')');
  expect([...found.keys()]).toEqual(['card-reader']);
  expect(pluginNames(marked)).toEqual(['card-reader']);
  // Whatever quotes the bundler writes, and before anything is marked.
  expect(pluginNames('x("auwla-plugin:torch");x(`auwla-plugin:echo`)')).toEqual(['torch', 'echo']);
  expect(pluginNames(source('torch'))).toEqual(['torch']);
});

it('knows `hostPlugin` by its import, under another name too', () => {
  const found: PluginFiles = new Map();
  const code = 'import { hostPlugin as native } from "@auwla/universal/plugin";\nconst a = native("torch");\nconst hostPlugin = (name) => name; hostPlugin(other);\n';
  expect(markPlugins(code, '/app/a.ts', found)).toContain('native("auwla-plugin:torch")');
  const own = 'const hostPlugin = (name) => name;\nhostPlugin(\'torch\');\n';
  expect(markPlugins(own, '/app/b.ts', new Map())).toBe(own);
});

it('says what is wrong with a name', () => {
  const mark = (name: string) => () => markPlugins(`import { hostPlugin } from '@auwla/universal/plugin';\nhostPlugin(${name});`, '/app/a.ts', new Map(), 'src/a.ts');
  expect(mark('which')).toThrow('src/a.ts: `hostPlugin` needs the plugin\'s name written out');
  for (const name of ['Torch', 'my_torch', '9torch', '-torch', '../torch', 'class']) {
    expect(mark(`'${name}'`)).toThrow(`a plugin can't be called "${name}"`);
  }
});

it('finds the folders beside the file, and leaves out a plugin that the finished code lost', () => {
  const root = folderWith({ ...torch, 'src/plugins/unused/index.ts': source('unused') });
  const plugins = pluginsOf(root, ['src/plugins/torch/index.ts']);
  expect(plugins).toEqual([{ name: 'torch', className: 'Torch', folder: join(root, 'src/plugins/torch'), from: 'src/plugins/torch' }]);
  expect(pluginLine(plugins)).toBe('Plugins in the app: torch (src/plugins/torch)');
});

it('stops at a plugin without its class, without any native code, and at two with one name', () => {
  const root = folderWith({
    'a/index.ts': source('card-reader'),
    'a/android/Reader.java': java('card_reader', 'Reader'),
    'b/index.ts': source('empty'),
    'c/index.ts': source('torch'),
    'c/android/Torch.java': java('torch', 'Torch'),
    'd/index.ts': source('torch'),
    'd/desktop/Torch.ts': '',
  });
  expect(() => pluginsOf(root, ['a/index.ts'])).toThrow('the plugin "card-reader" (a) has no android/CardReader.java. The build looks for its class `CardReader` there.');
  expect(() => pluginsOf(root, ['b/index.ts'])).toThrow('the plugin "empty" has no native code: there is no `android` and no `desktop` folder beside b/index.ts');
  expect(() => pluginsOf(root, ['c/index.ts', 'd/index.ts'])).toThrow('two plugins are called "torch": c and d');
});

it('takes one from a package only by the developer\'s word', () => {
  const root = folderWith({
    'node_modules/auwla-scanner/package.json': '{ "name": "auwla-scanner" }',
    'node_modules/auwla-scanner/dist/index.js': source('scanner'),
    'node_modules/auwla-scanner/android/Scanner.java': java('scanner', 'Scanner'),
  });
  const module = 'node_modules/auwla-scanner/dist/index.js';
  expect(() => pluginsOf(root, [module], ['other'], () => ['src/Pay.auwla'])).toThrow(
    'the package `auwla-scanner` brings native code (used in src/Pay.auwla).\nFix: If your app should have it, add this to native.config.ts: plugins: [\'other\', \'auwla-scanner\']',
  );
  expect(pluginsOf(root, [module], ['auwla-scanner'])).toEqual([
    { name: 'scanner', className: 'Scanner', folder: join(root, 'node_modules/auwla-scanner'), from: 'auwla-scanner' },
  ]);
});

it('gives another fingerprint for other native code', () => {
  const root = folderWith(torch);
  const [plugin] = pluginsOf(root, ['src/plugins/torch/index.ts']);
  const before = platformFingerprint(plugin!, 'android');
  expect(platformFingerprint(plugin!, 'android')).toBe(before);
  write(join(root, 'src/plugins/torch/android/Torch.java'), `${java('torch', 'Torch')}// more\n`);
  expect(platformFingerprint(plugin!, 'android')).not.toBe(before);
});

// ---- The Android project -----------------------------------------------------------------

/** An Android project as `writeProject` leaves it before the plugins come. */
const project = () => folderWith({
  'settings.gradle.kts': 'include(":app")\n',
  'build.gradle.kts': 'plugins {\n    id("com.android.application") version "8.10.1" apply false\n}\n',
  'app/src/main/java/dev/auwla/host/AppPlugins.java': 'none',
});

/** A plugin from its Android files alone. */
function plugin(name: string, className: string, files: Readonly<Record<string, string>>): NativePlugin {
  const folder = folderWith(Object.fromEntries(Object.entries(files).map(([path, text]) => [`android/${path}`, text])));
  return { name, className, folder, from: `src/plugins/${name}` };
}

it('makes a module of each plugin, and names them for the app', () => {
  const root = project();
  const reader = plugin('card-reader', 'CardReader', {
    'CardReader.java': java('card_reader', 'CardReader'),
    'inside/Chip.java': 'package plugins.card_reader.inside;\n',
    'AndroidManifest.xml': '<manifest />',
    'res/drawable/card.xml': '<vector />',
    'libraries.txt': '# Reads the chip.\ncom.example:chips:1.2.0 # and more\n\n',
  });
  const lines = writePlugins(root, [reader]);
  const read = (path: string) => readFileSync(join(root, path), 'utf8');

  expect(lines).toBe('    implementation(project(":auwla-plugin"))\n    implementation(project(":plugin-card-reader"))\n');
  expect(read('settings.gradle.kts')).toBe('include(":app")\ninclude(":auwla-plugin")\ninclude(":plugin-card-reader")\n');
  const main = 'plugin-card-reader/src/main';
  expect(read(`${main}/java/plugins/card_reader/CardReader.java`)).toContain('class CardReader');
  expect(read(`${main}/java/plugins/card_reader/inside/Chip.java`)).toContain('inside');
  expect(read(`${main}/AndroidManifest.xml`)).toBe('<manifest />');
  expect(read(`${main}/res/drawable/card.xml`)).toBe('<vector />');
  expect(existsSync(join(root, main, 'libraries.txt'))).toBe(false);
  const gradle = read('plugin-card-reader/build.gradle.kts');
  expect(gradle).toContain('namespace = "plugins.card_reader"');
  expect(gradle).toContain('implementation("com.example:chips:1.2.0")\n');
  expect(gradle).not.toContain('kotlin');
  expect(read('app/src/main/java/dev/auwla/host/AppPlugins.java')).toContain('plugins.put("card-reader", new plugins.card_reader.CardReader());');
  expect(existsSync(join(root, 'auwla-plugin/src/main/java/dev/auwla/plugin/Plugin.java'))).toBe(true);
});

it('has the plugins with an `onPush` asked about a push message, in an app that takes them', () => {
  const root = project();
  const file = 'app/src/main/java/dev/auwla/host/PushPlugins.java';
  const bell = plugin('loud-bell', 'LoudBell', { 'LoudBell.java': `${java('loud_bell', 'LoudBell')}// public boolean onPush (Context context, JSONObject message)\n` });
  const ring = plugin('ring', 'Ring', { 'Ring.kt': 'package plugins.ring\n\nclass Ring : Plugin() {\n    override fun onPush(context: Context, message: JSONObject) = true\n}\n' });
  const echo = plugin('echo', 'Echo', { 'Echo.java': `${java('echo', 'Echo')}// Not onPush(context, message).\n` });

  // Without push, nothing would call it.
  writePlugins(root, [ring]);
  expect(existsSync(join(root, file))).toBe(false);

  const none = readFileSync(new URL('../apis/push/android/PushPlugins.java', import.meta.url), 'utf8');
  write(join(root, file), none);
  writePlugins(root, [bell, echo]);
  expect(readFileSync(join(root, file), 'utf8')).toBe(none);

  writePlugins(root, [bell, ring, echo]);
  const made = readFileSync(join(root, file), 'utf8');
  expect(made.match(/\.ask\(.*/g)).toEqual(['.ask("ring", plugins.ring.Ring::new)']);
  expect(made).toContain('static boolean took(Context context, JSONObject message) {');
});

it('builds with Kotlin where a plugin is written in it, and only there', () => {
  const root = project();
  const echo = plugin('echo', 'Echo', { 'Echo.java': java('echo', 'Echo') });
  const wave = plugin('wave', 'Wave', { 'Wave.kt': 'package plugins.wave\n\nclass Wave : dev.auwla.plugin.Plugin()\n' });
  writePlugins(root, [echo, wave]);
  expect(readFileSync(join(root, 'build.gradle.kts'), 'utf8')).toMatch(/^plugins \{\n {4}id\("org\.jetbrains\.kotlin\.android"\) version "[\d.]+" apply false\n/);
  expect(readFileSync(join(root, 'plugin-wave/build.gradle.kts'), 'utf8')).toContain('id("org.jetbrains.kotlin.android")');
  expect(readFileSync(join(root, 'plugin-echo/build.gradle.kts'), 'utf8')).not.toContain('kotlin');
});

it('takes away the module of a plugin the app no longer uses, and keeps what Gradle built of the others', () => {
  const root = project();
  const [echo, wave] = ['echo', 'wave'].map((name) => {
    const className = name[0]!.toUpperCase() + name.slice(1);
    return plugin(name, className, { [`${className}.java`]: java(name, className) });
  });
  writePlugins(root, [echo!, wave!]);
  write(join(root, 'plugin-echo/build/built.txt'), '');
  write(join(root, 'plugin-echo/src/main/java/plugins/echo/Old.java'), '');
  writePlugins(root, [echo!]);
  expect(existsSync(join(root, 'plugin-wave'))).toBe(false);
  expect(existsSync(join(root, 'plugin-echo/build/built.txt'))).toBe(true);
  expect(existsSync(join(root, 'plugin-echo/src/main/java/plugins/echo/Old.java'))).toBe(false);
  expect(writePlugins(root, [])).toBe('');
  expect(existsSync(join(root, 'plugin-echo'))).toBe(false);
  expect(existsSync(join(root, 'auwla-plugin'))).toBe(false);
});

it('refuses a wrong package, a Gradle file and a library that is no address', () => {
  const wrong = (files: Readonly<Record<string, string>>) => () => writePlugins(project(), [plugin('echo', 'Echo', { 'Echo.java': java('echo', 'Echo'), ...files })]);
  expect(wrong({ 'Echo.java': 'package com.example;\nclass Echo {}' })).toThrow('src/plugins/echo/android/Echo.java must begin with `package plugins.echo;`');
  expect(wrong({ 'build.gradle.kts': '' })).toThrow('has a Gradle file (build.gradle.kts), which would run on your PC as the app is built');
  expect(wrong({ 'more/settings.gradle': '' })).toThrow('has a Gradle file (more/settings.gradle)');
  expect(wrong({ 'libraries.txt': 'chips") ; evil("' })).toThrow('is no library\'s address');
});

it('leaves out of Android a plugin with no side there', () => {
  const root = folderWith({ 'a/index.ts': source('window'), 'a/desktop/Window.ts': '' });
  expect(onAndroid(pluginsOf(root, ['a/index.ts']))).toEqual([]);
});

// ---- Permissions -------------------------------------------------------------------------

it('reads the permissions a manifest asks for', () => {
  expect(permissionsIn(`<manifest>
    <!-- <uses-permission android:name="android.permission.SEND_SMS" /> -->
    <uses-permission android:name="android.permission.READ_CONTACTS" />
    <uses-permission-sdk-23
        android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" tools:node="remove" />
    <uses-permission android:name="com.example.OWN" />
    <uses-permission android:name="android.permission.READ_CONTACTS" android:maxSdkVersion="30" />
  </manifest>`)).toEqual(['READ_CONTACTS', 'CAMERA']);
});

it('reads the permissions that a plugin\'s code names, and none in a comment', () => {
  expect(permissionsInCode(`import static android.Manifest.permission.CAMERA;
    // ask(Manifest.permission.SEND_SMS, …)
    /* android.permission.CALL_PHONE */
    String page = "https://example.com"; ask(Manifest.permission.READ_CONTACTS, then);
    allows("android.permission.NFC"); allows(Manifest.permission.READ_CONTACTS); allows("com.example.permission.OWN");
  `)).toEqual(['CAMERA', 'READ_CONTACTS', 'NFC']);
});

it('says what each plugin needs, and which of it Android gives without asking', () => {
  const buzz = plugin('buzz', 'Buzz', { 'Buzz.kt': 'val a = Manifest.permission.VIBRATE; val b = Manifest.permission.READ_CONTACTS' });
  expect(pluginPermissions([buzz])).toEqual([
    { name: 'VIBRATE', usedBy: 'the plugin buzz', asks: false, files: ['src/plugins/buzz'] },
    { name: 'READ_CONTACTS', usedBy: 'the plugin buzz', asks: true, files: ['src/plugins/buzz'] },
  ]);
  expect(() => checkPluginPermissions([buzz], [], ['READ_CONTACTS'])).not.toThrow();
});

const asks = (name: string) => `<manifest><uses-permission android:name="android.permission.${name}" /></manifest>`;

it('stops at a permission of a plugin that native.config.ts does not have', () => {
  const contacts = plugin('contacts', 'Contacts', { 'Contacts.java': 'ask(Manifest.permission.READ_CONTACTS, () -> {});' });
  expect(() => checkPluginPermissions([contacts], ['ACCESS_COARSE_LOCATION'], ['CAMERA'])).toThrow(
    'the plugin `contacts` (src/plugins/contacts) needs READ_CONTACTS, which people are asked for, or a store asks about.\n'
    + 'Fix: If your app should have it, add this to native.config.ts: android: { permissions: [\'CAMERA\', \'READ_CONTACTS\'] }',
  );
  expect(() => checkPluginPermissions([contacts], [], ['READ_CONTACTS'])).not.toThrow();
  // One of Auwla's own APIs has it in the app already.
  expect(() => checkPluginPermissions([contacts], ['READ_CONTACTS'], [])).not.toThrow();
  // A plugin may still have a manifest, for a service of its own.
  const service = plugin('player', 'Player', { 'AndroidManifest.xml': asks('RECORD_AUDIO') });
  expect(() => checkPluginPermissions([service], [], [])).toThrow('the plugin `player` (src/plugins/player) needs RECORD_AUDIO');
});

it('stops at one that a library brought into the finished app', () => {
  const merged = (kind: string, text: string) => folderWith({ [`app/build/intermediates/merged_manifest/${kind}/process/AndroidManifest.xml`]: text });
  expect(() => checkPermissions(merged('debug', asks('READ_PHONE_STATE')), false, [], [])).toThrow('a library that a plugin uses needs READ_PHONE_STATE');
  expect(() => checkPermissions(merged('release', asks('READ_PHONE_STATE')), true, [], ['READ_PHONE_STATE'])).not.toThrow();
  // What Auwla's own APIs need is there by their use.
  expect(() => checkPermissions(merged('debug', asks('POST_NOTIFICATIONS')), false, ['POST_NOTIFICATIONS'], [])).not.toThrow();
  expect(() => checkPermissions(folderWith({}), false, [], [])).toThrow('Android left no finished manifest');
});
