/** An app's `native.config.ts` (`src/config.ts`), read and checked by `src/build/native-config.ts`. */
import { afterAll, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NativeConfig } from '../src/config.ts';
import { checkReasons, nativeSettings, readNativeConfig } from '../src/build/native-config.ts';
import { onDevelopmentServer } from '../src/commands/run-app.ts';

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** A project folder whose package is called `my-notes`. */
function project(files: Readonly<Record<string, string | Buffer>> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'auwla-config-'));
  folders.push(root);
  for (const [name, content] of Object.entries({ 'package.json': '{ "name": "my-notes" }', ...files })) {
    writeFileSync(join(root, name), content);
  }
  return root;
}

/** The start of a PNG of this size, which is all that is read of one. */
function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(24);
  bytes.write('\x89PNG\r\n\x1a\n', 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

const check = (config: NativeConfig, root = project()) => nativeSettings(root, config, 'native.config.ts');

it('gives an app without the file its defaults', async () => {
  expect(await readNativeConfig(project())).toEqual({
    file: undefined,
    name: 'my-notes',
    id: undefined,
    version: '1.0.0',
    versionCode: 1_000_000,
    icon: undefined,
    server: undefined,
    developmentServer: undefined,
    links: [],
    background: '#ffffff',
    darkBackground: '#ffffff',
    edgeToEdge: false,
    keepData: true,
    leaveOut: [],
    desktop: { width: 480, height: 720, titleBar: 'system' },
    plugins: [],
    androidPermissions: [],
    reasons: {},
  });
});

it('reads the settings from the file', async () => {
  const root = project({
    'icon.png': png(1024, 1024),
    'native.config.ts': `
      const version: string = '1.4.12';
      export default { name: 'My Notes', id: 'com.ama.notes', version, icon: './icon.png',
        server: 'https://api.notes.com/', background: '#18181B', edgeToEdge: true };
    `,
  });
  expect(await readNativeConfig(root)).toEqual({
    file: 'native.config.ts',
    name: 'My Notes',
    id: 'com.ama.notes',
    version: '1.4.12',
    versionCode: 1_004_012,
    icon: join(root, 'icon.png'),
    // Without the slash at its end, which would double the one a request's path starts with.
    server: 'https://api.notes.com',
    developmentServer: undefined,
    links: [],
    background: '#18181b',
    darkBackground: '#18181b',
    edgeToEdge: true,
    keepData: true,
    leaveOut: [],
    desktop: { width: 480, height: 720, titleBar: 'system' },
    plugins: [],
    androidPermissions: [],
    reasons: {},
  });
});

it('says what is wrong with the file', async () => {
  await expect(readNativeConfig(project({ 'native.config.ts': 'export const name = "x";' })))
    .rejects.toThrow('auwla: native.config.ts must export its settings');
  await expect(readNativeConfig(project({ 'native.config.ts': 'throw new Error("no such thing");' })))
    .rejects.toThrow('auwla: native.config.ts could not be read: no such thing');
});

it('orders versions by their code, or takes the one given', () => {
  expect(check({ version: '1.10.0' }).versionCode).toBeGreaterThan(check({ version: '1.9.999' }).versionCode);
  expect(check({ version: '2.0.0', android: { versionCode: 7 } }).versionCode).toBe(7);
  expect(() => check({ version: '0.0.0' })).toThrow('the version code must be');
});

it('takes a server to develop on, and one for a release', () => {
  const servers = (server: NativeConfig['server']) => {
    const settings = check({ server });
    return [settings.developmentServer, settings.server];
  };
  // One address is the release's: while developing, the server on this PC is used.
  expect(servers('https://notes.com')).toEqual([undefined, 'https://notes.com']);
  expect(servers({ development: 'https://try.notes.com/', release: 'https://notes.com' })).toEqual(['https://try.notes.com', 'https://notes.com']);
  expect(servers({ development: 'https://notes.com' })).toEqual(['https://notes.com', undefined]);
});

it('takes the pages that links of the web open, on the app\'s server or a website named with them', () => {
  const links = (list: readonly string[], server: NativeConfig['server'] = 'https://notes.com/') => check({ server, links: list }).links;
  expect(links(['/', '/alert/:id', '/invite/*', '/*', '/a-b/v1.2/:id/edit'])).toEqual([
    { host: 'notes.com', path: '/' },
    { host: 'notes.com', path: '/alert/:id' },
    { host: 'notes.com', path: '/invite/*' },
    { host: 'notes.com', path: '/*' },
    { host: 'notes.com', path: '/a-b/v1.2/:id/edit' },
  ]);
  // The release's server: the one to develop on has other links, if any.
  expect(links(['/alert/:id'], { development: 'https://try.notes.com', release: 'https://notes.com' })).toEqual([{ host: 'notes.com', path: '/alert/:id' }]);
  expect(check({ links: ['https://WWW.notes.com/alert/:id'] }).links).toEqual([{ host: 'www.notes.com', path: '/alert/:id' }]);
});

it.each([
  ['alert/:id'], [''], ['//evil.com'], ['/alert/'], ['/alert?id=:id'], ['/a/*/b'], ['/a*'], ['/:id?'], ['/alert/" />'],
  ['http://notes.com/alert'], ['https://notes.com'], ['https://notes.com:8443/alert'], ['notes://alert'], [7],
])('refuses the link %j, which no phone could match', (link) => {
  expect(() => check({ server: 'https://notes.com', links: [link as string] })).toThrow(`auwla: native.config.ts: \`links\` has ${JSON.stringify(link)}. Write a page`);
});

it('develops on the server the settings name, unless the command line names another', () => {
  const settings = check({ server: { development: 'https://try.notes.com' } });
  const options = { root: '.', clientEntry: '', commandLine: '', configArguments: [] };
  expect(onDevelopmentServer(options, settings).serverURL).toBe('https://try.notes.com');
  expect(onDevelopmentServer({ ...options, serverURL: 'https://other.com' }, settings).serverURL).toBe('https://other.com');
  expect(onDevelopmentServer(options, check({ server: 'https://notes.com' })).serverURL).toBeUndefined();
});

it.each([
  [{ server: { develop: 'https://x.y' } }, 'there is no setting called "server.develop"'],
  [{ server: { development: 'x.y' } }, "`server.development` must be your server's address"],
  [{ nmae: 'x' }, 'there is no setting called "nmae"'],
  [{ android: { permission: [] } }, 'there is no setting called "android.permission"'],
  [{ desktop: { frame: false } }, 'there is no setting called "desktop.frame"'],
  [{ desktop: { minWidth: '300' } }, '`desktop.minWidth` must be a whole number of pixels'],
  [{ desktop: { titleBar: false } }, "`desktop.titleBar` must be 'system', or 'none'"],
  [{ name: ' ' }, '`name` must be'],
  [{ id: 'notes' }, '`id` must be like'],
  [{ id: 'com.1notes' }, '`id` must be like'],
  [{ version: '1.0' }, '`version` must be three numbers'],
  [{ version: '1.0.1000' }, '`version` must be three numbers'],
  [{ server: 'api.notes.com' }, "`server` must be your server's address"],
  [{ links: '/alert/:id' }, '`links` must be a list of your pages'],
  [{ links: ['/alert/:id'] }, '`links` has "/alert/:id", and there is no `server`'],
  [{ server: { development: 'https://x.y' }, links: ['/alert/:id'] }, '`links` has "/alert/:id", and there is no `server`'],
  [{ server: 'http://notes.com', links: ['/alert/:id'] }, '`links` has "/alert/:id", and only a website with https'],
  [{ server: 'https://notes.com:8443', links: ['/alert/:id'] }, '`links` has "/alert/:id", and only a website with https and no port'],
  [{ background: 'white' }, '`background` must be a color'],
  [{ background: { light: '#ffffff' } }, '`background` must be a color'],
  [{ edgeToEdge: 'yes' }, '`edgeToEdge` must be true or false'],
  [{ keepData: 2 }, '`keepData` must be true, false, or { version: 2 }'],
  [{ keepData: { version: '2' } }, '`keepData` must be true, false, or { version: 2 }'],
  [{ keepData: null }, '`keepData` must be true, false, or { version: 2 }'],
  [{ plugins: 'auwla-contacts' }, '`plugins` must be a list of packages'],
  [{ android: { permissions: 'READ_CONTACTS' } }, '`android.permissions` must be a list of Android\'s names'],
  [{ android: { permissions: ['READ_CONTACTS" />'] } }, '`android.permissions` must be a list of Android\'s names'],
  [{ leaveOut: ['camera'] }, '`leaveOut` names "camera", which is no native API'],
  [{ reasons: { location: ' ' } }, '`reasons.location` must be a sentence'],
  [{ icon: './none.png' }, 'there is no icon at ./none.png'],
])('refuses %j', (config, message) => {
  expect(() => check(config as NativeConfig)).toThrow(`auwla: native.config.ts: ${message}`);
});

it('takes Android\'s permissions by either of their names, each once', () => {
  expect(check({ android: { permissions: ['READ_CONTACTS', 'android.permission.READ_CONTACTS', 'android.permission.NFC'] } }).androidPermissions)
    .toEqual(['READ_CONTACTS', 'NFC']);
});

it('takes a reason for a plugin, and refuses one for something the finished app has not', () => {
  const settings = check({ reasons: { contacts: 'To find the people you know.', location: 'To show what is near.' } });
  expect(() => checkReasons(settings, ['contacts'])).not.toThrow();
  expect(() => checkReasons(settings, ['torch'])).toThrow(
    'auwla: native.config.ts: `reasons` names "contacts", which asks the person for nothing. There are: location, notification, files, unlock, torch.',
  );
  // One of our own that asks nobody. Refused here since a plugin may have its name: `contacts` is one of ours too.
  expect(() => checkReasons(check({ reasons: { vibrate: 'To buzz.' } }), [])).toThrow('`reasons` names "vibrate", which asks the person for nothing.');
});

it('takes a square PNG of 512 pixels or more as the icon', () => {
  const root = project({ 'small.png': png(256, 256), 'wide.png': png(1024, 512), 'photo.png': 'JPEG after all, whatever its name' });
  expect(() => check({ icon: 'small.png' }, root)).toThrow('small.png is 256 by 256 pixels');
  expect(() => check({ icon: 'wide.png' }, root)).toThrow('wide.png is 1024 by 512 pixels');
  expect(() => check({ icon: 'photo.png' }, root)).toThrow('photo.png is not a PNG picture');
});
