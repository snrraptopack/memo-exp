/**
 * `auwla android`'s own steps (`src/android/android.ts`): the app's Android project, and what it reads
 * from Java and `adb`. Building the project needs the Android SDK, so it is done where that is.
 */
import { afterAll, afterEach, beforeEach, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createKey, findKey, keyEnvironment } from '../src/android/android-key.ts';
import { fingerprintOf, linkAdvice } from '../src/android/app-links.ts';
import { neededPermissions } from '../src/build/native-apis.ts';
import { applicationId } from '../src/commands/phone-app.ts';
import { connectedPhones, openCommands, toolsURL, writeProject } from '../src/android/android.ts';
import { checkRelease } from '../src/commands/release.ts';
import type { NativeConfig } from '../src/config.ts';
import { findJava, javaVersion } from '../src/android/java.ts';
import { NATIVE_APIS } from '../apis/index.ts';
import { NATIVE_ELEMENTS } from '../elements/index.ts';
import { nativeSettings } from '../src/build/native-config.ts';

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** A new folder, for a project whose package is called `my-notes`. */
function projectFolder(): string {
  const root = mkdtempSync(join(tmpdir(), 'auwla-android-'));
  folders.push(root);
  writeFileSync(join(root, 'package.json'), '{ "name": "my-notes" }');
  return root;
}

/** An app's settings as its `native.config.ts` would give them. */
const settingsOf = (config: NativeConfig, root = projectFolder()) => nativeSettings(root, config, undefined);

it('writes the Android project with the bundle, the name and the SDK in it', () => {
  const root = projectFolder();
  const bundle = join(root, 'app.bundle');
  writeFileSync(bundle, 'first');
  const app = { root, settings: settingsOf({}, root), bundle, sdk: 'C:\\Users\\Ama\\Android\\Sdk' };

  const project = writeProject(app);
  expect(readFileSync(join(project, 'app/src/main/assets/app.bundle'), 'utf8')).toBe('first');
  expect(existsSync(join(project, 'app/src/main/java/dev/auwla/host/MainActivity.java'))).toBe(true);
  expect(existsSync(join(project, 'gradle/wrapper/gradle-wrapper.jar'))).toBe(true);
  expect(readFileSync(join(project, 'auwla.properties'), 'utf8'))
    .toBe('applicationId=dev.auwla.app.my_notes\nappName=my-notes\nversionCode=1000000\nversionName=1.0.0\nbackground=#ffffff\nedgeToEdge=false\nwatchPort=0\n');
  // A properties file reads `\\` as one backslash.
  expect(readFileSync(join(project, 'local.properties'), 'utf8')).toBe('sdk.dir=C:\\\\Users\\\\Ama\\\\Android\\\\Sdk\n');

  // Written again: what Gradle built stays, and a source file the package dropped goes.
  mkdirSync(join(project, 'app/build'), { recursive: true });
  writeFileSync(join(project, 'app/build/kept'), '');
  writeFileSync(join(project, 'app/src/main/old.txt'), '');
  writeFileSync(bundle, 'second');
  writeProject(app);
  expect(readFileSync(join(project, 'app/src/main/assets/app.bundle'), 'utf8')).toBe('second');
  expect(existsSync(join(project, 'app/build/kept'))).toBe(true);
  expect(existsSync(join(project, 'app/src/main/old.txt'))).toBe(false);
});

it('marks the app debuggable for Android Studio alone, as it opens and draws far slower with the mark', () => {
  const root = projectFolder();
  writeFileSync(join(root, 'app.bundle'), '');
  const project = writeProject({ root, settings: settingsOf({}, root), bundle: join(root, 'app.bundle'), sdk: '/sdk' });
  const gradle = readFileSync(join(project, 'app/build.gradle.kts'), 'utf8');
  // Without a line of its own, a debug build has the mark.
  const marks = [...gradle.matchAll(/isDebuggable = (.+)/g)].map((match) => match[1]!.trim());
  expect(marks).toEqual(['providers.gradleProperty("android.injected.invoked.from.ide").isPresent']);
});

it("puts the app's own name, id, colors and icon in the project", () => {
  const root = projectFolder();
  writeFileSync(join(root, 'app.bundle'), '');
  const icon = Buffer.alloc(24);
  icon.write('\x89PNG\r\n\x1a\n', 'latin1');
  icon.writeUInt32BE(512, 16);
  icon.writeUInt32BE(512, 20);
  writeFileSync(join(root, 'icon.png'), icon);

  const settings = settingsOf({
    name: "Ama's Café",
    id: 'com.ama.cafe',
    version: '2.1.0',
    icon: 'icon.png',
    background: '#18181b',
    edgeToEdge: true,
  }, root);
  const project = writeProject({ root, settings, bundle: join(root, 'app.bundle'), sdk: '/sdk' });

  // The quote is escaped for the Android resource, then its backslash for the properties file.
  expect(readFileSync(join(project, 'auwla.properties'), 'utf8')).toBe([
    'applicationId=com.ama.cafe',
    "appName=Ama\\\\'s Caf\\u00e9",
    'versionCode=2001000',
    'versionName=2.1.0',
    'background=#18181b',
    'edgeToEdge=true',
    'watchPort=0',
    '',
  ].join('\n'));
  const resources = join(project, 'app/src/main/res');
  expect(readFileSync(join(resources, 'drawable-nodpi/app_icon.png'))).toEqual(icon);
  expect(readFileSync(join(resources, 'mipmap-anydpi-v26/ic_launcher.xml'), 'utf8')).toContain('@drawable/app_icon');
});

it('gives the phone another background for the dark look, when the app has one', () => {
  const root = projectFolder();
  writeFileSync(join(root, 'app.bundle'), '');
  const dark = 'app/src/main/res/values-night/colors.xml';
  const write = (background: NativeConfig['background']) => writeProject({
    root, settings: settingsOf({ background }, root), bundle: join(root, 'app.bundle'), sdk: '/sdk',
  });

  const project = write({ light: '#FFFFFF', dark: '#0D1512' });
  expect(readFileSync(join(project, 'auwla.properties'), 'utf8')).toContain('background=#ffffff');
  expect(readFileSync(join(project, dark), 'utf8')).toContain('<color name="auwla_background">#0d1512</color>');
  write('#ffffff');
  expect(existsSync(join(project, dark))).toBe(false);
});

it('gives the app its web fonts as files, by the names of their families', () => {
  const root = mkdtempSync(join(tmpdir(), 'auwla-android-fonts-'));
  writeFileSync(join(root, 'app.bundle'), '');
  writeFileSync(join(root, 'plus.ttf'), 'font');
  writeFileSync(join(root, 'plus-bold.ttf'), 'bold');
  const fonts = [{ family: 'Plus Jakarta Sans', path: join(root, 'plus.ttf'), styles: { bold: join(root, 'plus-bold.ttf') } }];
  const project = writeProject({ root, settings: settingsOf({}, root), bundle: join(root, 'app.bundle'), sdk: '/sdk', fonts });
  expect(readFileSync(join(project, 'app/src/main/assets/fonts/Plus Jakarta Sans.ttf'), 'utf8')).toBe('font');
  expect(readFileSync(join(project, 'app/src/main/assets/fonts/Plus Jakarta Sans_bold.ttf'), 'utf8')).toBe('bold');
  rmSync(root, { recursive: true, force: true });
});

it('puts in only the elements the app uses, with Lynx\'s libraries for them', () => {
  const root = projectFolder();
  writeFileSync(join(root, 'app.bundle'), '');
  const write = (elements: typeof NATIVE_ELEMENTS) => {
    const project = writeProject({ root, settings: settingsOf({}, root), bundle: join(root, 'app.bundle'), sdk: '/sdk', elements });
    const java = join(project, 'app/src/main/java/dev/auwla/host');
    return {
      java: readdirSync(java).filter((file) => file.endsWith('Behavior.java')).sort(),
      registry: readFileSync(join(java, 'NativeElements.java'), 'utf8'),
      gradle: readFileSync(join(project, 'app/build.gradle.kts'), 'utf8'),
    };
  };

  const every = write(NATIVE_ELEMENTS);
  for (const { library, behaviors, needs = [] } of NATIVE_ELEMENTS) {
    for (const other of needs) {
      expect(every.gradle).toContain(`    implementation("${other}")\n`);
    }
    // One of our own needs no library of Lynx's.
    if (library !== undefined) {
      expect(every.gradle).toContain(`    implementation("org.lynxsdk.lynx:${library}:$lynxVersion")\n`);
    }
    for (const behavior of behaviors) {
      expect(every.java).toContain(`${behavior}.java`);
      expect(every.registry).toContain(`elements.add(new ${behavior}());`);
    }
  }

  // What draws an `<svg>` on the emulator is in debug builds alone.
  expect(every.gradle).toContain('    debugImplementation("com.caverock:androidsvg-aar:1.4")\n');
  const emulatorSvg = (buildType: string) => (
    readFileSync(join(root, '.auwla/android/app/src', buildType, 'java/dev/auwla/host/EmulatorSvg.java'), 'utf8')
  );
  expect(emulatorSvg('debug')).toContain('com.caverock.androidsvg');
  expect(emulatorSvg('release')).not.toContain('com.caverock.androidsvg');

  // One the app stopped using goes again, with its library. The host's own stay.
  const none = write([]);
  expect(none.java).toEqual(['PictureBehavior.java', 'TextAreaBehavior.java', 'TextFieldBehavior.java']);
  expect(none.registry).not.toContain('elements.add');
  expect(none.gradle).not.toContain('xelement-svg');
  expect(none.gradle).not.toContain('androidsvg');
});

it('puts in only the native APIs the app uses, with their permissions', () => {
  const root = projectFolder();
  writeFileSync(join(root, 'app.bundle'), '');
  const write = (names: readonly string[]) => {
    const apis = NATIVE_APIS.filter(({ name }) => names.includes(name));
    const permissions = neededPermissions(apis, '');
    const project = writeProject({ root, settings: settingsOf({}, root), bundle: join(root, 'app.bundle'), sdk: '/sdk', apis, permissions });
    const main = join(project, 'app/src/main');
    return {
      java: readdirSync(join(main, 'java/dev/auwla/host')).filter((file) => file.endsWith('Api.java') && file !== 'NativeApi.java').sort(),
      registry: readFileSync(join(main, 'java/dev/auwla/host/NativeApis.java'), 'utf8'),
      manifest: readFileSync(join(main, 'AndroidManifest.xml'), 'utf8'),
      resources: ['xml/auwla_photos.xml', 'drawable/ic_notification.xml'].filter((file) => existsSync(join(main, 'res', file))).map((file) => file.split('/')[1]),
      permissions: [...readFileSync(join(main, 'AndroidManifest.xml'), 'utf8').matchAll(/android\.permission\.(\w+)/g)].map((match) => match[1]),
    };
  };

  const some = write(['clipboard', 'vibrate']);
  expect(some.java).toEqual(['ClipboardApi.java', 'VibrateApi.java']);
  expect(some.registry).toContain('apis.put("clipboard", new ClipboardApi(screen));');
  expect(some.permissions).toEqual(['INTERNET', 'ACCESS_NETWORK_STATE', 'VIBRATE']);

  // Files bring their part of the manifest, and notifications their picture.
  const more = write(['files', 'notification']);
  expect(more.manifest).toContain('android:authorities="${applicationId}.photos"');
  expect(more.manifest.indexOf('<provider')).toBeLessThan(more.manifest.indexOf('</application>'));
  expect(more.resources).toEqual(['auwla_photos.xml', 'ic_notification.xml']);

  // What takes a server's messages, which only Google's part of the phone may give it, and that part for Android to show the app.
  const news = write(['notification', 'push']);
  expect(news.manifest).toContain('    <queries>\n        <package android:name="com.google.android.gms" />\n    </queries>\n');
  expect(news.manifest.indexOf('<queries>')).toBeLessThan(news.manifest.indexOf('<application'));
  expect(news.manifest).toContain('android:permission="com.google.android.c2dm.permission.SEND"');
  expect(news.permissions).toEqual(['INTERNET', 'ACCESS_NETWORK_STATE', 'POST_NOTIFICATIONS']);
  expect(news.manifest).toContain('<uses-permission android:name="com.google.android.c2dm.permission.RECEIVE" />');

  // What lets the page hear where the phone is while the app is hidden, only for an app that wants that.
  expect(news.manifest).not.toContain('<service');
  const trip = write(['location', 'location-hidden', 'notification']);
  expect(trip.registry).toContain('apis.put("location-hidden", new HiddenLocationApi(screen));');
  expect(trip.manifest).toContain('android:foregroundServiceType="location"');
  expect(trip.permissions).toEqual(['INTERNET', 'ACCESS_NETWORK_STATE', 'ACCESS_COARSE_LOCATION', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'WAKE_LOCK', 'POST_NOTIFICATIONS']);

  // One the app stopped using goes again, with its permission.
  const none = write([]);
  expect(none.manifest).not.toContain('queries');
  expect(none.java).toEqual([]);
  expect(none.registry).not.toContain('apis.put');
  expect(none.resources).toEqual([]);
  expect(none.manifest).not.toContain('<provider');
  expect(none.permissions).toEqual(['INTERNET', 'ACCESS_NETWORK_STATE']);
});

it('has the reasons an app gives for what it asks the person, in any language', () => {
  const root = projectFolder();
  writeFileSync(join(root, 'app.bundle'), '');
  const settings = settingsOf({ reasons: { location: 'Pour voir les vélos "près" de toi.' } }, root);
  const project = writeProject({ root, settings, bundle: join(root, 'app.bundle'), sdk: '/sdk' });
  const java = readFileSync(join(project, 'app/src/main/java/dev/auwla/host/NativeApis.java'), 'utf8');
  expect(java).toContain('            case "location":\n                return "Pour voir les v\\u00e9los \\"pr\\u00e8s\\" de toi.";');
});

it('opens the app for the links it names, each website apart', () => {
  const root = projectFolder();
  writeFileSync(join(root, 'app.bundle'), '');
  const manifestWith = (config: NativeConfig) => {
    const project = writeProject({ root, settings: settingsOf(config, root), bundle: join(root, 'app.bundle'), sdk: '/sdk' });
    return readFileSync(join(project, 'app/src/main/AndroidManifest.xml'), 'utf8');
  };

  const manifest = manifestWith({ server: 'https://notes.com', links: ['/alert/:id', '/about', 'https://ama.org/invite/*'] });
  const filters = [...manifest.matchAll(/<intent-filter android:autoVerify="true">([\s\S]*?)<\/intent-filter>/g)]
    .map((match) => [...match[1]!.matchAll(/<data (.*?) \/>/g)].map((data) => data[1]));
  // Android mixes what is in one filter, so the paths of two websites in one would each open the app on both.
  expect(filters).toEqual([
    ['android:scheme="https" android:host="notes.com"', 'android:pathPattern="/alert/..*"', 'android:path="/about"'],
    ['android:scheme="https" android:host="ama.org"', 'android:pathPattern="/invite/.*"'],
  ]);
  // They come in at a screen of their own, in no task of the app's. On the app's screen each would open a second app over the first.
  const [main, links] = [...manifest.matchAll(/<activity[\s\S]*?<\/activity>/g)].map(([activity]) => activity);
  expect(main).toContain('android:name=".MainActivity"');
  expect(main).not.toContain('autoVerify');
  expect(links).toContain('android:name=".LinkScreen"');
  expect(links).toContain('android:taskAffinity=""');

  // The website's address alone, which has no path at all.
  expect(manifestWith({ server: 'https://notes.com', links: ['/'] })).toContain('<data android:path="/" />\n                <data android:path="" />');

  const none = manifestWith({ server: 'https://notes.com' });
  expect(none).not.toContain('LinkScreen');
  expect(none).not.toContain('auwla:links');
});

// ---- A release -------------------------------------------------------------------------------

/** The variables that name a key, as they were. */
const KEY_VARIABLES = ['AUWLA_KEYSTORE', 'AUWLA_KEYSTORE_PASSWORD', 'AUWLA_KEY_ALIAS', 'AUWLA_KEY_PASSWORD'];
const original = Object.fromEntries(KEY_VARIABLES.map((name) => [name, process.env[name]]));

/** Put `values` in the environment, and take the other key variables out of it. */
function setKeyVariables(values: Readonly<Record<string, string | undefined>>): void {
  for (const name of KEY_VARIABLES) {
    if (values[name] === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = values[name];
    }
  }
}

beforeEach(() => setKeyVariables({}));
afterEach(() => setKeyVariables(original));

const server = { entry: 'server.ts' };

it('refuses a release that lacks an id or a reachable server, and says what to do', () => {
  expect(() => checkRelease({}, settingsOf({}))).toThrow("`id: 'com.yourcompany.myapp'`");
  expect(() => checkRelease({ server }, settingsOf({ id: 'com.ama.notes' }))).toThrow('a released app cannot reach the one on this PC');
  expect(() => checkRelease({ server }, settingsOf({ id: 'com.ama.notes', server: 'http://notes.com' }))).toThrow('over HTTPS only');
  expect(checkRelease({ server, serverURL: 'https://notes.com' }, settingsOf({ id: 'com.ama.notes' }))).toBe('com.ama.notes');
});

it("signs with the key in the environment, as a build machine's", () => {
  const keystore = join(projectFolder(), 'key.jks');
  writeFileSync(keystore, '');
  process.env.AUWLA_KEYSTORE = keystore;
  expect(() => findKey('com.ama.notes')).toThrow('AUWLA_KEYSTORE_PASSWORD and AUWLA_KEY_ALIAS must be set too');

  process.env.AUWLA_KEYSTORE_PASSWORD = 'secret';
  process.env.AUWLA_KEY_ALIAS = 'upload';
  expect(keyEnvironment(findKey('com.ama.notes')!)).toEqual({
    AUWLA_KEYSTORE: keystore,
    AUWLA_KEYSTORE_PASSWORD: 'secret',
    AUWLA_KEY_ALIAS: 'upload',
    AUWLA_KEY_PASSWORD: 'secret',
  });
});

/** Whether this machine has a Java to make a key with. */
const java = (() => {
  try {
    return findJava();
  } catch {
    return undefined;
  }
})();

it.skipIf(java === undefined)('makes a key once, and signs with it from then on', async () => {
  const keys = join(projectFolder(), 'keys');
  expect(findKey('com.ama.notes', keys)).toBeUndefined();

  const key = await createKey(java!, 'com.ama.notes', 'Ama, Notes & Co', keys);
  expect(findKey('com.ama.notes', keys)).toEqual(key);
  expect(existsSync(key.keystore)).toBe(true);
  expect(key.password.length).toBeGreaterThan(20);
  const listed = Bun.spawnSync(['keytool', '-list', '-v', '-keystore', key.keystore, '-storepass', key.password]);
  expect(listed.stdout.toString()).toContain('Alias name: release');
  expect(listed.stdout.toString()).toContain('CN="Ama, Notes & Co"');

  // The website names the key by its fingerprint, and a release prints the file to put there.
  const fingerprint = /SHA256: ([\dA-F:]{95})/.exec(listed.stdout.toString())![1]!;
  expect(fingerprintOf(java!, key)).toBe(fingerprint);
  expect(() => fingerprintOf(java!, { ...key, password: 'wrong' })).toThrow(`auwla: the key in ${key.keystore} could not be read`);
  const advice = linkAdvice([{ host: 'notes.com', path: '/' }, { host: 'notes.com', path: '/alert/:id' }], 'com.ama.notes', fingerprint);
  expect(advice).toContain('Links to notes.com open the app once');
  expect(JSON.parse(advice.slice(advice.indexOf('['), advice.lastIndexOf(']') + 1))).toEqual([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: 'com.ama.notes', sha256_cert_fingerprints: [fingerprint] },
  }]);

  await expect(createKey(java!, 'com.ama.notes', 'Notes', keys)).rejects.toThrow('already has a key');
}, 30_000);

it("makes an app id Android takes from any app's name", () => {
  expect(applicationId('Notes')).toBe('dev.auwla.app.notes');
  expect(applicationId('my-app.v2')).toBe('dev.auwla.app.my_app_v2');
  expect(applicationId('2048')).toBe('dev.auwla.app.app_2048');
});

it("reads Java's version, old and new", () => {
  expect(javaVersion('openjdk version "21.0.5" 2024-10-15 LTS')).toBe(21);
  expect(javaVersion('Picked up JAVA_TOOL_OPTIONS: -Dx=1\nopenjdk version "25" 2025-09-16')).toBe(25);
  expect(javaVersion('java version "1.8.0_401"')).toBe(8);
  expect(javaVersion('')).toBeUndefined();
});

it('reads the connected phones and their state', () => {
  const output = '* daemon started successfully\r\nList of devices attached\r\nR58M123\tdevice\r\nemulator-5554\tunauthorized\r\n\r\n';
  expect(connectedPhones(output)).toEqual([
    { serial: 'R58M123', state: 'device' },
    { serial: 'emulator-5554', state: 'unauthorized' },
  ]);
  expect(connectedPhones('List of devices attached\n\n')).toEqual([]);
});

it('has an emulator draw with Vulkan before the app opens, and leaves a phone as it is', () => {
  const open = ['shell', 'am', 'start', '-n', 'com.ama.notes/dev.auwla.host.MainActivity'];
  expect(openCommands('R58M123', 'com.ama.notes')).toEqual([open]);

  // With OpenGL, the emulator itself ends when an app draws a soft shadow.
  const [first, second] = openCommands('emulator-5554', 'com.ama.notes');
  expect(first!.join(' ')).toContain('setprop debug.hwui.renderer skiavk');
  expect(second).toEqual(open);
});

it("names Google's download for each system", () => {
  expect(toolsURL('win32', 'x64')).toEndWith('/commandlinetools-win_latest.zip');
  expect(toolsURL('darwin', 'arm64')).toEndWith('/commandlinetools-mac_arm64_latest.zip');
  expect(toolsURL('darwin', 'x64')).toEndWith('/commandlinetools-mac_x86_64_latest.zip');
  expect(toolsURL('linux', 'x64')).toEndWith('/commandlinetools-linux_latest.zip');
});
