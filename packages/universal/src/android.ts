/**
 * `auwla android`: the app as an Android app of its own, an APK, installed and opened on the phone
 * connected by USB.
 *
 *     auwla android                     build the APK, install it and open it; an app with a server
 *                                       is served from this PC, over the cable, until Ctrl+C
 *     auwla android --server <url>      the same, on a server that runs somewhere else
 *     auwla android --release           build the app for a store, signed, on its deployed server
 *
 * What either one lacks, it offers to get: the Android tools the first time on a PC, and the key
 * an app is signed with on its first release.
 *
 * The app's name, id, icon and server come from its `native.config.ts` (`config.ts`).
 *
 * The Android side is a small project in this package (`android/`): one screen that runs the app's
 * Lynx bundle. This command copies it into the app's `.auwla/android/`, puts the bundle and the
 * app's name in it, and builds it with Gradle, which the project's wrapper downloads the first
 * time.
 *
 * It needs Java and the Android SDK, and not Android Studio. Neither needs administrator rights.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKey, findKey, keyEnvironment, keysFolder, type SigningKey } from './android-key.ts';
import { ask, canAsk } from './ask.ts';
import { findJava, javaEnvironment, type Java } from './java.ts';
import { buildNative } from './native-build.ts';
import type { NativeApi } from './native-apis.ts';
import type { NativeElement } from './native-elements.ts';
import { readNativeConfig, type NativeSettings } from './native-config.ts';
import { appName, buildApp, DEFAULT_SERVER_PORT, run, startServer, type NativeCommandOptions } from './run-app.ts';

/** What `auwla android` takes besides. */
export interface AndroidOptions extends NativeCommandOptions {
  /** The app's server where it is deployed. Without it, the app uses one started on this PC. */
  readonly serverURL?: string;
  /** Log the phone's requests and sockets to its system log (`adb logcat`). */
  readonly logNetwork?: boolean;
  /** Build the app for a store: signed, and on its deployed server. */
  readonly release?: boolean;
}

/** The Android project this package ships. */
const ANDROID_PROJECT = fileURLToPath(new URL('../android', import.meta.url));

/** Each native API's Java, in a folder of its name (`native-apis.ts`). */
const ANDROID_APIS = fileURLToPath(new URL('../android-apis', import.meta.url));

/** The Java of each element Lynx has as a library, in a folder of its name (`native-elements.ts`). */
const ANDROID_ELEMENTS = fileURLToPath(new URL('../android-elements', import.meta.url));

/** The Android app's screen (`android/app/src/main/AndroidManifest.xml`). */
const MAIN_ACTIVITY = 'dev.auwla.host.MainActivity';

/**
 * The parts of the Android SDK a build uses: `adb`, and what the project's `compileSdk` and
 * `buildToolsVersion` name (`android/app/build.gradle.kts`). `sdkmanager` puts each in the folder
 * its name spells: `platforms/android-36`.
 */
const SDK_PACKAGES = ['platform-tools', 'platforms;android-36', 'build-tools;36.0.0'];

/** Where Google lists the SDK's command line tools, for when their download moves. */
const SDK_TOOLS_PAGE = 'https://developer.android.com/studio#command-line-tools-only';

/** `auwla android`: build the app's APK, and run it on the connected phone, or build a release. */
export async function runAndroid(options: AndroidOptions): Promise<number> {
  // Everything that could stop the build is checked first, as the app's own build takes a while.
  const settings = await readNativeConfig(options.root);
  const releaseId = options.release === true ? checkRelease(options, settings) : undefined;
  const java = findJava();
  const sdk = await sdkOrInstall(java);
  const release = releaseId === undefined ? undefined : {
    id: releaseId,
    environment: keyEnvironment(await keyOrCreate(java, releaseId, settings.name)),
  };

  await buildApp(options);

  // Over the cable, the phone reaches this PC's port at its own `localhost` (`adb reverse`).
  const port = options.port ?? DEFAULT_SERVER_PORT;
  const servedHere = options.server !== undefined && options.serverURL === undefined && release === undefined;
  const serverURL = options.serverURL ?? (servedHere ? `http://localhost:${port}` : settings.server);

  const { bundle, apis, elements } = await buildNative({
    root: options.root,
    clientEntry: options.clientEntry,
    ...(options.server === undefined ? {} : { server: options.server }),
    ...(serverURL === undefined ? {} : { serverURL }),
    networkLog: options.logNetwork === true,
    leaveOut: settings.leaveOut,
    outDir: join('dist', 'native-android'),
  });

  const project = writeProject({ root: options.root, settings, bundle, sdk, apis, elements });
  if (apis.length > 0) {
    console.log(`\nNative APIs the app uses: ${apis.map((api) => api.title).join(', ')}`);
  }
  console.log('\nBuilding the Android app. The first time, this downloads Gradle and Lynx, which takes a few minutes.\n');
  const code = await run(java.command, [
    '-classpath',
    join(project, 'gradle', 'wrapper', 'gradle-wrapper.jar'),
    'org.gradle.wrapper.GradleWrapperMain',
    // A store takes a bundle (`.aab`), and makes each phone's APK from it. The APK is for trying
    // the release on a phone, or giving to people directly.
    ...(release === undefined ? ['assembleDebug'] : ['bundleRelease', 'assembleRelease']),
  ], project, { env: { ...javaEnvironment(java), ...release?.environment } });
  if (code !== 0) {
    throw new Error('auwla: the Android build failed; Gradle says why above.');
  }

  const outputs = join(project, 'app', 'build', 'outputs');
  const file = join(options.root, 'dist', appName(options.root));
  if (release !== undefined) {
    copyFileSync(join(outputs, 'bundle', 'release', 'app-release.aab'), `${file}.aab`);
    copyFileSync(join(outputs, 'apk', 'release', 'app-release.apk'), `${file}-release.apk`);
    console.log([
      '',
      `${settings.name} ${settings.version} is ready to publish.`,
      '',
      `  Its id:            ${release.id}`,
      `  Its number:        ${settings.versionCode} (a store takes only a higher one next time)`,
      ...(serverURL === undefined ? [] : [`  Its server:        ${serverURL}`]),
      '',
      `  The app itself:    ${file}-release.apk`,
      '                     Send it to a phone and open it there.',
      `  For Google Play:   ${file}.aab`,
      '                     Only for uploading. A phone cannot install it.',
      '',
    ].join('\n'));
    return await offerRelease({ adb: join(sdk, 'platform-tools', executable('adb')), apk: `${file}-release.apk`, id: release.id, cwd: options.root });
  }

  const apk = `${file}.apk`;
  copyFileSync(join(outputs, 'apk', 'debug', 'app-debug.apk'), apk);
  console.log(`\nThe Android app: ${apk}`);

  const id = settings.id ?? applicationId(appName(options.root));
  return await openOnPhone({ adb: join(sdk, 'platform-tools', executable('adb')), apk, id, options, port, servedHere });
}

/** What a release needs of the app itself: an id of its own, and a server people can reach. */
export function checkRelease(options: Pick<AndroidOptions, 'server' | 'serverURL'>, settings: NativeSettings): string {
  if (settings.id === undefined) {
    throw new Error("auwla: a released app needs an id of its own, which can never change afterwards. Add one to native.config.ts: `id: 'com.yourcompany.myapp'`.");
  }

  const server = options.serverURL ?? settings.server;
  if (options.server !== undefined && server === undefined) {
    throw new Error("auwla: this app has a server, and a released app cannot reach the one on this PC. Say where it is deployed: `server: 'https://…'` in native.config.ts, or `--server <url>`.");
  }
  if (server !== undefined && !server.startsWith('https://')) {
    throw new Error(`auwla: a released app talks to its server over HTTPS only, and this one is ${server}.`);
  }
  return settings.id;
}

/**
 * The key the app called `id` is signed with. An app with none on this PC is being released for the
 * first time, or was released from another one; only the person knows which, so it asks.
 */
async function keyOrCreate(java: Java, id: string, name: string): Promise<SigningKey> {
  const key = findKey(id);
  if (key !== undefined) {
    return key;
  }

  const elsewhere = `If ${id} was released before, it must keep its key: copy the key's two files into ${keysFolder()}.`;
  if (!canAsk()) {
    throw new Error(`auwla: there is no key on this PC to sign ${id} with. Run this in a terminal to make one, or name one in the environment (AUWLA_KEYSTORE).\n${elsewhere}`);
  }

  console.log([
    '',
    `Android apps are signed with a key, and there is none for ${id} on this PC.`,
    elsewhere,
    '',
  ].join('\n'));
  if (!await ask('Is this its first release? A new key is made for it.', false)) {
    throw new Error(`auwla: nothing was built. ${elsewhere}`);
  }
  return await createKey(java, id, name);
}

/** Offer to put a finished release on the connected phone, when there is one, and someone to ask. */
async function offerRelease({ adb, apk, id, cwd }: {
  readonly adb: string;
  readonly apk: string;
  readonly id: string;
  readonly cwd: string;
}): Promise<number> {
  // Without someone to ask, as in a build on a server, or without adb, there is nothing to offer.
  if (!canAsk() || !existsSync(adb)) {
    return 0;
  }

  const phones = phonesAt(adb);
  const phone = phones.find(({ state }) => state === 'device');
  if (phone === undefined) {
    console.log(`It was not installed. ${noPhoneMessage(phones)}`);
    return 0;
  }
  if (!await ask('Install it on the connected phone?', true)) {
    return 0;
  }

  const onPhone = (...args: string[]) => run(adb, ['-s', phone.serial, ...args], cwd);
  if (await onPhone('install', '-r', apk) !== 0) {
    // The usual reason: the copy `auwla android` put there is signed with another key.
    console.log('\nAndroid refused it. If the phone has the copy you develop with, that one must go first, as it is\nsigned with another key. What that copy saved on the phone goes with it.\n');
    if (!await ask('Remove the copy on the phone, and install this one?', false)) {
      return 0;
    }
    await onPhone('uninstall', id);
    if (await onPhone('install', apk) !== 0) {
      throw new Error('auwla: the app was built, but not installed; adb says why above.');
    }
  }
  return await onPhone('shell', 'am', 'start', '-n', `${id}/${MAIN_ACTIVITY}`);
}

/** The phones connected to this PC. */
function phonesAt(adb: string): { serial: string; state: string }[] {
  const listed = spawnSync(adb, ['devices'], { encoding: 'utf8', windowsHide: true });
  return connectedPhones(listed.stdout ?? '');
}

/** Why none of `phones` can take the app, and what to do about it. */
export function noPhoneMessage(phones: readonly { readonly state: string }[]): string {
  return phones.some(({ state }) => state === 'unauthorized')
    ? 'The phone has not allowed this PC yet: unlock it, accept "Allow USB debugging", and run this again.'
    : 'No phone is connected. Connect one by USB with USB debugging on, and run this again to install and open the app.';
}

/** Install the APK on the connected phone and open it, with the app's server when it runs here. */
async function openOnPhone({ adb, apk, id, options, port, servedHere }: {
  readonly adb: string;
  readonly apk: string;
  readonly id: string;
  readonly options: AndroidOptions;
  readonly port: number;
  readonly servedHere: boolean;
}): Promise<number> {
  if (!existsSync(adb)) {
    throw new Error('auwla: the Android SDK has no adb, which installs the app on a phone.');
  }

  const phones = phonesAt(adb);
  const phone = phones.find(({ state }) => state === 'device');
  if (phone === undefined) {
    console.log(noPhoneMessage(phones));
    if (servedHere) {
      console.log("This APK reaches the app's server through a cable to this PC. For one that works anywhere, name the deployed server: `auwla android --server <url>`, or `auwla android --release` for a store.");
    }
    return 0;
  }

  /** One adb command on that phone, showing its output. */
  const onPhone = async (...args: string[]) => {
    const code = await run(adb, ['-s', phone.serial, ...args], options.root);
    if (code !== 0) {
      throw new Error(`auwla: \`adb ${args.join(' ')}\` failed; it says why above.`);
    }
  };

  const server = servedHere ? await startServer({ ...options, port }, 'localhost') : undefined;
  process.once('exit', () => server?.stop());
  try {
    if (server !== undefined) {
      await onPhone('reverse', `tcp:${port}`, `tcp:${port}`);
    }
    // `-r` replaces an earlier build and keeps what the app saved.
    await onPhone('install', '-r', apk);
    await onPhone('shell', 'am', 'start', '-n', `${id}/${MAIN_ACTIVITY}`);
  } catch (error) {
    server?.stop();
    throw error;
  }

  if (server === undefined) {
    return 0;
  }

  console.log([
    '',
    `The app is open on the phone, on this PC's server: ${server.url}/ (open it in a browser too).`,
    'Keep the cable in: the phone reaches the server through it. Press Ctrl+C to stop.',
    '',
  ].join('\n'));
  return await new Promise<number>((resolve) => {
    process.once('SIGINT', () => resolve(0));
    process.once('SIGTERM', () => resolve(0));
  }).finally(() => server.stop());
}

/** The phones in what `adb devices` prints: each line a serial number, a tab, and its state. */
export function connectedPhones(output: string): { serial: string; state: string }[] {
  return output
    .split(/\r?\n/)
    .map((line) => /^(\S+)\t(\S+)/.exec(line))
    .filter((match) => match !== null)
    .map((match) => ({ serial: match[1]!, state: match[2]! }));
}

/**
 * Write the Android project for the app into `.auwla/android/`, and give its folder. What Gradle
 * built there before stays, so the next build redoes only what changed.
 */
export function writeProject({ root, settings, bundle, sdk, apis = [], elements = [] }: {
  readonly root: string;
  readonly settings: NativeSettings;
  readonly bundle: string;
  readonly sdk: string;
  /** The native APIs the app uses, which are the only ones to go in. */
  readonly apis?: readonly NativeApi[];
  /** The elements the app uses that come as libraries, likewise. */
  readonly elements?: readonly NativeElement[];
}): string {
  const project = join(root, '.auwla', 'android');
  const main = join(project, 'app', 'src', 'main');
  // The sources are written anew, so a file this package no longer has does not linger.
  rmSync(join(project, 'app', 'src'), { recursive: true, force: true });
  cpSync(ANDROID_PROJECT, project, { recursive: true });

  mkdirSync(join(main, 'assets'), { recursive: true });
  copyFileSync(bundle, join(main, 'assets', 'app.bundle'));
  if (settings.icon !== undefined) {
    writeIcon(join(main, 'res'), settings.icon);
  }
  writeApis(main, apis);
  writeElements(project, elements);
  if (settings.darkBackground !== settings.background) {
    writeDarkBackground(join(main, 'res'), settings.darkBackground);
  }

  writeFileSync(join(project, 'auwla.properties'), properties({
    applicationId: settings.id ?? applicationId(appName(root)),
    appName: androidText(settings.name),
    versionCode: String(settings.versionCode),
    versionName: settings.version,
    background: settings.background,
    edgeToEdge: String(settings.edgeToEdge),
  }));
  writeFileSync(join(project, 'local.properties'), properties({ 'sdk.dir': sdk }));
  return project;
}

/** The app's background while the phone is set to dark, which Android then takes from `values-night`. */
function writeDarkBackground(resources: string, color: string): void {
  mkdirSync(join(resources, 'values-night'), { recursive: true });
  writeFileSync(join(resources, 'values-night', 'colors.xml'), `<?xml version="1.0" encoding="utf-8"?>
<!-- What the app has another of while the phone is set to dark, from its native.config.ts. -->
<resources>
    <color name="auwla_background">${color}</color>
</resources>
`);
}

/**
 * Put the native APIs the app uses in its project. Each one's folder holds its class; some have
 * resources too (`res/`), and something of their own for the app's manifest (`manifest.xml`). The
 * manifest also gets the permissions they need.
 */
function writeApis(main: string, apis: readonly NativeApi[]): void {
  const java = join(main, 'java', 'dev', 'auwla', 'host');
  for (const { name } of apis) {
    const folder = join(ANDROID_APIS, name);
    for (const file of readdirSync(folder).filter((entry) => entry.endsWith('.java'))) {
      copyFileSync(join(folder, file), join(java, file));
    }
    if (existsSync(join(folder, 'res'))) {
      cpSync(join(folder, 'res'), join(main, 'res'), { recursive: true });
    }
  }

  writeFileSync(join(java, 'NativeApis.java'), [
    'package dev.auwla.host;',
    '',
    'import java.util.HashMap;',
    'import java.util.Map;',
    '',
    '/** The native APIs this app uses, written by `auwla android`. */',
    'final class NativeApis {',
    '',
    '    private NativeApis() {}',
    '',
    '    static Map<String, NativeApi> of(AppScreen screen) {',
    '        Map<String, NativeApi> apis = new HashMap<>();',
    ...apis.map(({ name, javaClass }) => `        apis.put("${name}", new ${javaClass}(screen));`),
    '        return apis;',
    '    }',
    '}',
    '',
  ].join('\n'));

  const manifest = join(main, 'AndroidManifest.xml');
  const permissions = [...new Set(apis.flatMap((api) => api.permissions))];
  const components = apis
    .map(({ name }) => join(ANDROID_APIS, name, 'manifest.xml'))
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, 'utf8'));
  // Given as functions, so that a `$` in what goes in is only a `$`.
  writeFileSync(manifest, readFileSync(manifest, 'utf8')
    .replace(/ *<!-- auwla:permissions.*?-->\r?\n/, () => (
      permissions.map((name) => `    <uses-permission android:name="android.permission.${name}" />\n`).join('')
    ))
    .replace(/ *<!-- auwla:components.*?-->\r?\n/, () => components.join('')));
}

/** Put the elements the app uses in its project: their classes, and Lynx's libraries they are in. */
function writeElements(project: string, elements: readonly NativeElement[]): void {
  const java = join(project, 'app', 'src', 'main', 'java', 'dev', 'auwla', 'host');
  for (const { name } of elements) {
    cpSync(join(ANDROID_ELEMENTS, name), java, { recursive: true });
  }

  writeFileSync(join(java, 'NativeElements.java'), [
    'package dev.auwla.host;',
    '',
    'import com.lynx.tasm.behavior.Behavior;',
    '',
    'import java.util.ArrayList;',
    'import java.util.List;',
    '',
    '/** The elements this app uses beside the ones every app has, written by `auwla android`. */',
    'final class NativeElements {',
    '',
    '    private NativeElements() {}',
    '',
    '    static List<Behavior> all() {',
    '        List<Behavior> elements = new ArrayList<>();',
    ...elements.flatMap(({ behaviors }) => behaviors).map((behavior) => `        elements.add(new ${behavior}());`),
    '        return elements;',
    '    }',
    '}',
    '',
  ].join('\n'));

  const gradle = join(project, 'app', 'build.gradle.kts');
  const libraries = elements
    .flatMap(({ library, needs }) => [`org.lynxsdk.lynx:${library}:$lynxVersion`, ...(needs === undefined ? [] : [needs])])
    .map((name) => `    implementation("${name}")\n`)
    .join('');
  // Given as a function, so that the `$` of `$lynxVersion` is only a `$`.
  writeFileSync(gradle, readFileSync(gradle, 'utf8').replace(/ *\/\/ auwla:libraries.*\r?\n/, () => libraries));
}

/**
 * Put the app's own icon in place of Auwla's. Android draws an icon on a square of 108 units, of
 * which a phone shows the middle 72 cut to its own shape. So the picture is set in by 18 on each
 * side, a sixth, which shows all of it but its corners.
 */
function writeIcon(resources: string, icon: string): void {
  mkdirSync(join(resources, 'drawable-nodpi'), { recursive: true });
  copyFileSync(icon, join(resources, 'drawable-nodpi', 'app_icon.png'));
  writeFileSync(join(resources, 'mipmap-anydpi-v26', 'ic_launcher.xml'), `<?xml version="1.0" encoding="utf-8"?>
<!-- The app's icon on the phone, from its native.config.ts. -->
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/auwla_background" />
    <foreground>
        <inset android:drawable="@drawable/app_icon" android:inset="16.67%" />
    </foreground>
</adaptive-icon>
`);
}

/** Text as an Android string resource holds it, where a quote, `@` and `?` mean something. */
function androidText(text: string): string {
  return text.replace(/[\\'"]/g, (character) => `\\${character}`).replace(/^[@?]/, (character) => `\\${character}`);
}

/**
 * The app's id on the phone, which names one app among all others: `dev.auwla.app.<name>`. Each
 * part of an id is lowercase letters, digits and `_`, and starts with a letter.
 */
export function applicationId(name: string): string {
  const plain = name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  return `dev.auwla.app.${/^[a-z]/.test(plain) ? plain : `app_${plain}`}`;
}

/**
 * A Java properties file. A backslash, as in a Windows path, starts an escape there, and a letter
 * outside plain ASCII is written as one (`\u00e9`), since such a file has no other way to hold it.
 */
function properties(values: Readonly<Record<string, string>>): string {
  const escaped = (value: string) => value
    .replaceAll('\\', '\\\\')
    .replace(/[^\x20-\x7e]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return Object.entries(values)
    .map(([key, value]) => `${key}=${escaped(value)}\n`)
    .join('');
}

// ---- The Android SDK ----------------------------------------------------------------

/** The Android SDK's folder, once it has the parts a build uses, which this offers to install. */
async function sdkOrInstall(java: Java): Promise<string> {
  const found = findSdk();
  const missing = found === undefined ? SDK_PACKAGES : missingPackages(found);
  if (found !== undefined && missing.length === 0) {
    return found;
  }

  const sdk = found ?? newSdkFolder();
  if (!canAsk()) {
    throw new Error(`auwla: building an Android app needs ${missing.join(', ')} of the Android SDK, in ${sdk}. Run this in a terminal to install them, or set ANDROID_HOME to an SDK that has them.`);
  }

  console.log([
    '',
    `Building an Android app needs Google's Android tools, which this PC ${found === undefined ? 'does not have' : 'has only some of'}.`,
    `They go into ${sdk}. No Android Studio or administrator rights are needed.`,
    '',
  ].join('\n'));
  if (!await ask('Install them now?', true)) {
    throw new Error('auwla: the Android tools are needed to build the app. If you have them somewhere already, set ANDROID_HOME to their folder.');
  }
  await installSdk(java, sdk);
  return sdk;
}

/** The parts of the SDK a build uses that `sdk` lacks. */
function missingPackages(sdk: string): string[] {
  return SDK_PACKAGES.filter((name) => !existsSync(join(sdk, ...name.split(';'))));
}

/** Where to put an SDK on a PC that has none. */
function newSdkFolder(): string {
  return process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || defaultSdkFolder();
}

/** The Android SDK's folder: where the environment says, or where Android's own tools put it. */
function findSdk(): string | undefined {
  const folders = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, defaultSdkFolder()];
  // `licenses` is there once its terms were accepted, without which a build cannot use it.
  return folders.find((folder) => folder !== undefined && folder !== '' && existsSync(join(folder, 'licenses')));
}

/** Where Android Studio puts the SDK, so either one finds what the other installed. */
function defaultSdkFolder(): string {
  if (process.platform === 'win32') {
    return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Android', 'Sdk');
  }
  return process.platform === 'darwin' ? join(homedir(), 'Library', 'Android', 'sdk') : join(homedir(), 'Android', 'Sdk');
}

/**
 * Install the parts of the Android SDK a build needs, in the user's own folder. Google's
 * `sdkmanager` does it, and asks the person to read and accept its terms.
 */
async function installSdk(java: Java, sdk: string): Promise<void> {
  const tools = join(sdk, 'cmdline-tools', 'latest');
  const sdkmanager = join(tools, 'bin', process.platform === 'win32' ? 'sdkmanager.bat' : 'sdkmanager');
  if (!existsSync(sdkmanager)) {
    await downloadTools(sdk, tools);
  }

  console.log('\nGoogle asks you to accept its terms: answer y to do so.\n');
  const code = await runScript(sdkmanager, [`--sdk_root=${sdk}`, ...SDK_PACKAGES], sdk, javaEnvironment(java));
  if (code !== 0 || !existsSync(join(sdk, 'licenses')) || missingPackages(sdk).length > 0) {
    throw new Error('auwla: the Android tools were not all installed. Run this again; it continues where it stopped.');
  }
  console.log('\nThe Android tools are ready.\n');
}

/** Download the SDK's command line tools, and unpack them into `tools`. */
async function downloadTools(sdk: string, tools: string): Promise<void> {
  const url = toolsURL(process.platform, process.arch);
  const byHand = `Download "Command line tools only" from ${SDK_TOOLS_PAGE}, put what is inside its cmdline-tools folder into ${tools}, and run this again.`;
  console.log(`Downloading the Android SDK's command line tools: ${url}`);

  // Unpacked beside where they go, so moving them there is a rename on the same disk.
  mkdirSync(join(sdk, 'cmdline-tools'), { recursive: true });
  const work = mkdtempSync(join(sdk, 'cmdline-tools', 'download-'));
  try {
    const archive = join(work, 'tools.zip');
    // `curl` comes with Windows, macOS and most Linux systems. Unlike Node's `fetch`, it trusts the
    // certificates Windows trusts, which a company's network may add to, and it shows its progress.
    const downloaded = await run(systemProgram('curl'), ['--fail', '--location', '--retry', '3', '--progress-bar', '--output', archive, url], work);
    if (downloaded !== 0) {
      throw new Error(`auwla: the download failed; curl says why above.\n${byHand}`);
    }

    const [command, args] = unzipCommand(archive, work);
    const unpacked = await run(command, args, work);
    if (unpacked !== 0) {
      throw new Error(`auwla: the downloaded tools could not be unpacked.\n${byHand}`);
    }
    // The archive holds one folder, `cmdline-tools`, and `sdkmanager` expects to be in `latest`.
    rmSync(tools, { recursive: true, force: true });
    renameSync(join(work, 'cmdline-tools'), tools);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Google's download of the SDK's command line tools for this computer. */
export function toolsURL(platform: NodeJS.Platform, arch: string): string {
  const system = platform === 'win32' ? 'win' : platform === 'darwin' ? `mac_${arch === 'arm64' ? 'arm64' : 'x86_64'}` : 'linux';
  return `https://dl.google.com/android/repository/commandlinetools-${system}_latest.zip`;
}

/** The command that unpacks a zip: `tar` on Windows, whose own one reads them. */
function unzipCommand(archive: string, folder: string): [string, string[]] {
  return process.platform === 'win32'
    ? [systemProgram('tar'), ['-xf', archive, '-C', folder]]
    : ['unzip', ['-q', archive, '-d', folder]];
}

/**
 * A program that comes with the system. On Windows it is named by its full path, since another of
 * the same name, such as Git's, may come first and behave differently.
 */
function systemProgram(name: string): string {
  return process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', `${name}.exe`) : name;
}

/** Run a script, which on Windows is a `.bat` that only the command prompt runs. */
function runScript(script: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv): Promise<number> {
  if (process.platform !== 'win32') {
    return run(script, args, cwd, { env });
  }
  // The command prompt takes one line, with the whole of it in quotes besides each part's own.
  const line = [script, ...args].map((part) => `"${part}"`).join(' ');
  return run(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], cwd, { windowsVerbatimArguments: true, env });
}

/** A program's file name on this system. */
function executable(name: string): string {
  return process.platform === 'win32' ? `${name}.exe` : name;
}
