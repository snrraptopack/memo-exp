/**
 * `auwla android`: the app as an Android app of its own, an APK, installed and opened on the phone
 * connected by USB.
 *
 *     auwla android                     build the APK, install it and open it; an app with a server
 *                                       is served from this PC, over the cable, until Ctrl+C
 *     auwla android --watch             the same, and show each change in the app as it is saved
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
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { NativeApi } from '../../apis/index.ts';
import type { NativeElement } from '../../elements/index.ts';
import { fingerprintOf, linkAdvice, linkScreen } from './app-links.ts';
import { checkPermissions, checkPluginPermissions, onAndroid, pluginPermissions, writePlugins } from './android-plugins.ts';
import { createKey, findKey, keyEnvironment, keysFolder, type SigningKey } from './android-key.ts';
import { ask, canAsk } from '../commands/ask.ts';
import { findJava, javaEnvironment, type Java } from './java.ts';
import { serveUpdates, watchProject } from './live-updates.ts';
import { buildNative, type NativeBuild, type NativeBuildOptions } from '../build/native-build.ts';
import { watchNative, type NativeWatch } from '../build/native-watch.ts';
import { fontBytes, type FontFile } from '../build/google-fonts.ts';
import { checkSensitive, permissionLines, type NeededPermission } from '../build/native-apis.ts';
import { platformFingerprint, pluginLine, type NativePlugin } from '../build/native-plugins.ts';
import { checkReasons, readNativeConfig, type NativeSettings } from '../build/native-config.ts';
import { ANDROID_FOLDER, APIS_FOLDER, ELEMENTS_FOLDER } from '../package-folders.ts';
import { appName, buildApp, DEFAULT_SERVER_PORT, onDevelopmentServer, run, startServer, type NativeCommandOptions } from '../commands/run-app.ts';

/** What `auwla android` takes besides. */
export interface AndroidOptions extends NativeCommandOptions {
  /** Log the phone's requests and sockets to its system log (`adb logcat`). */
  readonly logNetwork?: boolean;
  /** Build the app for a store: signed, and on its deployed server. */
  readonly release?: boolean;
  /** Keep building the app as its files are saved, and show each build on the phone. */
  readonly watch?: boolean;
}

/** The Android app's screen (`android/app/src/main/AndroidManifest.xml`). */
const MAIN_ACTIVITY = 'dev.auwla.host.MainActivity';

/**
 * The phone's port that leads to this PC's bundles with `--watch` (`live-updates.ts`). It is built into
 * the app, so it is always the same one; on this PC it may be any.
 */
const WATCH_PORT = 3100;

/**
 * The parts of the Android SDK a build uses: `adb`, and what the project's `compileSdk` and
 * `buildToolsVersion` name (`android/app/build.gradle.kts`). `sdkmanager` puts each in the folder
 * its name spells: `platforms/android-36`.
 */
const SDK_PACKAGES = ['platform-tools', 'platforms;android-36', 'build-tools;36.0.0'];

/** Where Google lists the SDK's command line tools, for when their download moves. */
const SDK_TOOLS_PAGE = 'https://developer.android.com/studio#command-line-tools-only';

/** `auwla android`: build the app's APK, and run it on the connected phone, or build a release. */
export async function runAndroid(asked: AndroidOptions): Promise<number> {
  // Everything that could stop the build is checked first, as the app's own build takes a while.
  const settings = await readNativeConfig(asked.root);
  const releaseId = asked.release === true ? checkRelease(asked, settings) : undefined;
  const options = releaseId === undefined ? onDevelopmentServer(asked, settings) : asked;
  const java = findJava();
  const sdk = await sdkOrInstall(java);
  const key = releaseId === undefined ? undefined : await keyOrCreate(java, releaseId, settings.name);
  const release = key === undefined ? undefined : { id: releaseId!, key, environment: keyEnvironment(key) };

  if (options.watch === true) {
    return await watchOnPhone({ options, settings, java, sdk });
  }

  await buildApp(options);

  // Over the cable, the phone reaches this PC's port at its own `localhost` (`adb reverse`).
  const port = options.port ?? DEFAULT_SERVER_PORT;
  const servedHere = options.server !== undefined && options.serverURL === undefined && release === undefined;
  const serverURL = options.serverURL ?? (servedHere ? `http://localhost:${port}` : settings.server);

  const built = await buildNative(bundleOptions(options, settings, serverURL));
  const outputs = await buildAndroidApp({ options, settings: keepClear(settings, built), built, java, sdk, ...(release === undefined ? {} : { signing: release.environment }) });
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
      ...(settings.links.length === 0 ? [] : [linkAdvice(settings.links, release.id, fingerprintOf(java, release.key))]),
    ].join('\n'));
    return await offerRelease({ adb: join(sdk, 'platform-tools', executable('adb')), apk: `${file}-release.apk`, id: release.id, cwd: options.root });
  }

  const apk = keepApk(options.root, outputs);
  console.log(`\nThe Android app: ${apk}`);

  const id = idOf(options.root, settings);
  return await openOnPhone({ adb: join(sdk, 'platform-tools', executable('adb')), apk, id, options, port, servedHere });
}

/** What to say of an app that asks for the whole screen and does not leave room for the bars. */
const NO_ROOM = [
  'Your app has `edgeToEdge: true`, but its styles never leave room for the clock and the battery, so the page stays below them.',
  'To fill the whole screen, add this to what is at the top of your pages: `padding-top: env(safe-area-inset-top)`.',
].join('\n');

/**
 * The settings, with the page kept between the phone's bars when it would run under them unprepared: the app asks for
 * the whole screen (`edgeToEdge`), and no style of it leaves room at the top.
 */
export function keepClear(settings: NativeSettings, { leavesRoom }: Pick<NativeBuild, 'leavesRoom'>): NativeSettings & { readonly leftNoRoom?: true } {
  return settings.edgeToEdge && !leavesRoom ? { ...settings, edgeToEdge: false, leftNoRoom: true } : settings;
}

/** How the app's bundle is built for its Android app, on the server at `serverURL`. */
function bundleOptions(options: AndroidOptions, settings: NativeSettings, serverURL: string | undefined): NativeBuildOptions {
  return {
    root: options.root,
    clientEntry: options.clientEntry,
    ...(options.server === undefined ? {} : { server: options.server }),
    ...(serverURL === undefined ? {} : { serverURL }),
    networkLog: options.logNetwork === true,
    leaveOut: settings.leaveOut,
    plugins: settings.plugins,
    keepData: settings.keepData,
    outDir: join('dist', 'native-android'),
    fontsGo: 'apart',
  };
}

/**
 * Build the Android app around the app's bundle with Gradle, and give the folder of what it made. With
 * `signing`, the environment that names a key, it is a release.
 */
async function buildAndroidApp({ options, settings, built, java, sdk, signing, watchPort }: {
  readonly options: AndroidOptions;
  readonly settings: ReturnType<typeof keepClear>;
  readonly built: NativeBuild;
  readonly java: Java;
  readonly sdk: string;
  readonly signing?: NodeJS.ProcessEnv;
  readonly watchPort?: number;
}): Promise<string> {
  const { bundle, apis, elements, fonts } = built;
  const plugins = onAndroid(built.plugins);
  checkReasons(settings, plugins.map(({ name }) => name));
  checkSensitive(apis, built.permissions, settings.androidPermissions);
  const own = built.permissions.map(({ name }) => name);
  checkPluginPermissions(plugins, own, settings.androidPermissions);
  const permissions = [...built.permissions, ...pluginPermissions(plugins)];
  if (settings.leftNoRoom === true) {
    console.log(`\n${NO_ROOM}`);
  }
  const project = writeProject({ root: options.root, settings, bundle, sdk, apis, permissions, plugins, elements, fonts, ...(watchPort === undefined ? {} : { watchPort }) });
  const named = apis.filter(({ name }) => name !== 'plugins');
  if (named.length > 0) {
    console.log(`\nNative APIs the app uses: ${named.map((api) => api.title).join(', ')}`);
  }
  if (plugins.length > 0) {
    console.log(`\n${pluginLine(plugins)}`);
  }
  if (permissions.length > 0) {
    console.log(`\nPermissions the app has for them:\n${permissionLines(permissions).join('\n')}`);
  }
  console.log('\nBuilding the Android app. The first time, this downloads Gradle and Lynx, which takes a few minutes.\n');
  const code = await run(java.command, [
    '-classpath',
    join(project, 'gradle', 'wrapper', 'gradle-wrapper.jar'),
    'org.gradle.wrapper.GradleWrapperMain',
    // A store takes a bundle (`.aab`), and makes each phone's APK from it. The APK is for trying
    // the release on a phone, or giving to people directly.
    ...(signing === undefined ? ['assembleDebug'] : ['bundleRelease', 'assembleRelease']),
  ], project, { env: { ...javaEnvironment(java), ...signing } });
  if (code !== 0) {
    throw new Error('auwla: the Android build failed; Gradle says why above.');
  }
  if (plugins.length > 0) {
    checkPermissions(project, signing !== undefined, own, settings.androidPermissions);
  }
  return join(project, 'app', 'build', 'outputs');
}

/** Copy the APK for trying the app out of what Gradle made, to `dist/<name>.apk`. */
function keepApk(root: string, outputs: string): string {
  const apk = join(root, 'dist', `${appName(root)}.apk`);
  mkdirSync(join(root, 'dist'), { recursive: true });
  copyFileSync(join(outputs, 'apk', 'debug', 'app-debug.apk'), apk);
  return apk;
}

/** The app's id on the phone: its own, or one made of its name. */
function idOf(root: string, settings: NativeSettings): string {
  return settings.id ?? applicationId(appName(root));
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
  let code = 0;
  for (const command of openCommands(phone.serial, id)) {
    code = await onPhone(...command);
  }
  return code;
}

/** The phones connected to this PC. */
function phonesAt(adb: string): { serial: string; state: string }[] {
  const listed = spawnSync(adb, ['devices'], { encoding: 'utf8', windowsHide: true });
  return connectedPhones(listed.stdout ?? '');
}

/**
 * What an emulator is told before an app opens there: draw with Vulkan, where it has that.
 *
 * It draws with OpenGL otherwise, and Google's emulator (37.3) ends at once when an app draws a soft
 * shadow with it, or a page that has several. It forgets this when it starts again.
 */
const DRAW_WITH_VULKAN = 'if pm list features | grep -q android.hardware.vulkan.version; then setprop debug.hwui.renderer skiavk; fi';

/** The `adb` commands that open the app called `id` on the phone or emulator `serial`, in order. */
export function openCommands(serial: string, id: string): string[][] {
  const open = ['shell', 'am', 'start', '-n', `${id}/${MAIN_ACTIVITY}`];
  // A real phone keeps the settings its owner has.
  return serial.startsWith('emulator-') ? [['shell', DRAW_WITH_VULKAN], open] : [open];
}

/** Why none of `phones` can take the app, and what to do about it. */
function noPhoneMessage(phones: readonly { readonly state: string }[]): string {
  return phones.some(({ state }) => state === 'unauthorized')
    ? 'The phone has not allowed this PC yet: unlock it, accept "Allow USB debugging", and run this again.'
    : 'No phone is connected. Connect one by USB with USB debugging on, or start an emulator, and run this again to install and open the app.';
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
    for (const command of openCommands(phone.serial, id)) {
      await onPhone(...command);
    }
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

// ---- Showing each change as it is saved ---------------------------------------------------

/**
 * `auwla android --watch`: install and open the app, then build its bundle again each time a file is
 * saved, and give it to the app over the cable. Only a change to what the Android app itself is made
 * of (`androidParts`) takes a new build of it. Runs until Ctrl+C.
 *
 * The app's server is the one of `auwla dev`, so a change to a server function is there at once, and
 * the app may be open in a browser beside the phone.
 */
async function watchOnPhone({ options, settings: firstSettings, java, sdk }: {
  readonly options: AndroidOptions;
  readonly settings: NativeSettings;
  readonly java: Java;
  readonly sdk: string;
}): Promise<number> {
  const { root } = options;
  const adb = join(sdk, 'platform-tools', executable('adb'));
  const phones = phonesAt(adb);
  const phone = phones.find(({ state }) => state === 'device');
  if (phone === undefined) {
    throw new Error(`auwla: ${noPhoneMessage(phones)}`);
  }

  const port = options.port ?? DEFAULT_SERVER_PORT;
  const servedHere = options.server !== undefined && options.serverURL === undefined;
  const serverURL = options.serverURL ?? (servedHere ? `http://localhost:${port}` : firstSettings.server);

  // Followed from before the first build, so a file saved during it is not missed.
  const changes = watchProject(root);
  const updates = await serveUpdates(undefined, (text) => tellReport(root, text));
  const server = servedHere ? await startServer({ ...options, port }, 'localhost', 'dev') : undefined;
  process.once('exit', () => server?.stop());
  process.once('SIGINT', () => process.exit(0));
  process.once('SIGTERM', () => process.exit(0));

  /** One adb command on that phone. It prints nothing; the answer says whether it worked, or why not. */
  const onPhone = (...args: string[]) => {
    const done = spawnSync(adb, ['-s', phone.serial, ...args], { encoding: 'utf8', windowsHide: true });
    return { worked: done.status === 0, says: `${done.stdout ?? ''}${done.stderr ?? ''}`.trim() };
  };
  /** Lead the phone's ports to this PC. Pulling the cable out ends that, so it is done for each change. */
  const connectPhone = () => (
    onPhone('reverse', `tcp:${WATCH_PORT}`, `tcp:${updates.port}`).worked
    && (server === undefined || onPhone('reverse', `tcp:${port}`, `tcp:${port}`).worked)
  );

  /** What the app on the phone was built with. */
  let installed: AndroidParts | undefined;
  /** The build that stays between two saves, and the settings it was made with. */
  let builder: { readonly settings: string; readonly watch: NativeWatch } | undefined;

  /**
   * Build the app as its files are now, of which `changed` were saved, and show it on the phone. Gives
   * what to say of it.
   */
  const show = async (changed?: readonly string[]): Promise<string> => {
    const asked = await readNativeConfig(root);
    const how = JSON.stringify(asked);
    if (builder?.settings !== how) {
      await builder?.watch.close();
      builder = { settings: how, watch: watchNative({ ...bundleOptions(options, asked, serverURL), quiet: true }) };
    }
    const next = await builder.watch.build(changed);
    const settings = keepClear(asked, next);
    const id = idOf(root, settings);
    const bundle = readFileSync(next.bundle);
    const parts = androidParts(settings, next);

    if (installed === undefined || needsNewApp(installed, parts)) {
      const outputs = await buildAndroidApp({ options, settings, built: next, java, sdk, watchPort: WATCH_PORT });
      const apk = keepApk(root, outputs);
      // Given out before the app opens, which starts with what is given out.
      updates.publish(id, bundle);
      connectPhone();
      console.log('Installing on the phone…');
      for (const command of [['install', '-r', apk], ...openCommands(phone.serial, id)]) {
        const { worked, says } = onPhone(...command);
        if (!worked) {
          throw new Error(`auwla: the app was not ${command[0] === 'install' ? 'installed' : 'opened'} on the phone: ${says}`);
        }
      }
      installed = parts;
      return 'the app was installed again';
    }

    const isNew = updates.publish(id, bundle);
    if (!connectPhone()) {
      return 'the phone is not connected: plug it in and save again';
    }
    return isNew ? 'shown in the app' : 'nothing new in the app itself';
  };

  console.log(`Building ${firstSettings.name} for Android…`);
  try {
    await show();
  } catch (error) {
    // Nothing is on the phone yet, so the command ends, and with it all that it started.
    await builder?.watch.close();
    server?.stop();
    updates.close();
    changes.close();
    throw error;
  }
  console.log([
    '',
    'The app is open on the phone. Save a file, and the app shows the change.',
    ...(server === undefined ? [] : [`The app's server: ${server.url}/ (open it in a browser too)`]),
    'Keep the cable in. Press Ctrl+C to stop.',
    '',
  ].join('\n'));

  while (true) {
    const files = await changes.next();
    const started = Date.now();
    const what = files.length === 1 ? files[0]! : `${files[0]!} and ${files.length - 1} more`;
    try {
      const result = await show(files);
      console.log(`${what}: ${result} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    } catch (error) {
      // A mistake in the file just saved: the app stays as it is until the next one.
      console.error(`\n${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
}

/**
 * Tell what the app on the phone reports of itself: how long its start took and where it stood still
 * (`StartReport.java`), why it closed the last time (`LastEnd.java`), and errors. All of it goes to a file, as only the
 * first line of a place in the code is of use at a glance. What happened to each touch, and to the focus of a text
 * field, is only in the file.
 */
function tellReport(root: string, text: string): void {
  const [summary = '', place] = text.split('\n');
  const file = join('.auwla', 'app-report.txt');
  appendFileSync(join(root, file), `${new Date().toISOString()}  ${text.trimEnd()}\n\n`);
  if (/^(?:Touch, |A text field )/.test(summary)) {
    return;
  }
  console.log(place === undefined ? summary : `${summary}\n${place}\n    More in ${file}`);
}

/** What an Android app is made of beside its bundle, which it takes a new build to change. */
export interface AndroidParts {
  /** Its settings and its icon, as text to compare. */
  readonly settings: string;
  /** The native APIs, their permissions, the plugins as their code is now, the elements and the fonts in it. */
  readonly names: readonly string[];
}

export function androidParts(settings: NativeSettings, { apis, permissions = [], plugins = [], elements, fonts = [] }: Pick<NativeBuild, 'apis' | 'elements'> & Partial<Pick<NativeBuild, 'permissions' | 'plugins' | 'fonts'>>): AndroidParts {
  return {
    settings: JSON.stringify([settings, settings.icon === undefined ? '' : readFileSync(settings.icon, 'base64')]),
    names: [...apis.map(({ name }) => `api ${name}`), ...permissions.map(({ name }) => `permission ${name}`), ...onAndroid(plugins).map((plugin) => `plugin ${plugin.name} ${platformFingerprint(plugin, 'android')}`), ...elements.map(({ name }) => `element ${name}`), ...fonts.flatMap(({ path, styles = {} }) => [path, ...Object.values(styles)]).map((path) => `font ${basename(path)}`)],
  };
}

/** Whether the app `installed` lacks something of `next`. What it has too much does no harm. */
export function needsNewApp(installed: AndroidParts, next: AndroidParts): boolean {
  return installed.settings !== next.settings || next.names.some((name) => !installed.names.includes(name));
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
export function writeProject({ root, settings, bundle, sdk, apis = [], permissions = [], plugins = [], elements = [], fonts = [], watchPort = 0 }: {
  readonly root: string;
  readonly settings: NativeSettings;
  readonly bundle: string;
  readonly sdk: string;
  /** The native APIs the app uses, which are the only ones to go in. */
  readonly apis?: readonly NativeApi[];
  /** The permissions they and the app's plugins need (`neededPermissions`, `pluginPermissions`). */
  readonly permissions?: readonly NeededPermission[];
  /** The app's plugins that do something on Android. */
  readonly plugins?: readonly NativePlugin[];
  /** The elements the app uses that come as libraries, likewise. */
  readonly elements?: readonly NativeElement[];
  /** The web fonts of the app. */
  readonly fonts?: readonly FontFile[];
  /** The phone's port that leads to this PC's bundles (`WATCH_PORT`), for `--watch` alone. */
  readonly watchPort?: number;
}): string {
  const project = join(root, '.auwla', 'android');
  const main = join(project, 'app', 'src', 'main');
  // The sources are written anew, so a file this package no longer has does not linger.
  rmSync(join(project, 'app', 'src'), { recursive: true, force: true });
  cpSync(ANDROID_FOLDER, project, { recursive: true });

  mkdirSync(join(main, 'assets'), { recursive: true });
  copyFileSync(bundle, join(main, 'assets', 'app.bundle'));
  mkdirSync(join(main, 'assets', 'fonts'));
  for (const font of fonts) {
    // By the family's name, which `AppFonts.java` finds it by.
    writeFileSync(join(main, 'assets', 'fonts', `${font.family}.ttf`), fontBytes(font));
    for (const [style, path] of Object.entries(font.styles ?? {})) {
      writeFileSync(join(main, 'assets', 'fonts', `${font.family}_${style}.ttf`), fontBytes({ path }));
    }
  }
  if (settings.icon !== undefined) {
    writeIcon(join(main, 'res'), settings.icon);
  }
  writeApis(main, { used: apis, permissions: [...permissions.map(({ name }) => name), ...settings.androidPermissions], reasons: settings.reasons });
  const manifest = join(main, 'AndroidManifest.xml');
  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(/ *<!-- auwla:links.*?-->\r?\n/, () => linkScreen(settings.links)));
  writeElements(project, elements, writePlugins(project, plugins));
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
    watchPort: String(watchPort),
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
 * Put the native APIs the app uses in its project. Each one's `android/` folder holds its class; some
 * have resources too (`res/`), and something of their own for the app's manifest (`manifest.xml`).
 * The manifest also gets the permissions they need.
 */
function writeApis(main: string, { used, permissions, reasons }: {
  readonly used: readonly NativeApi[];
  readonly permissions: readonly string[];
  readonly reasons: NativeSettings['reasons'];
}): void {
  const apis = used.filter(({ javaClass }) => javaClass !== undefined);
  const java = join(main, 'java', 'dev', 'auwla', 'host');
  for (const { name } of apis) {
    const folder = join(APIS_FOLDER, name, 'android');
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
    '',
    '    /** What the app wants the permission of one for (`reasons` in `native.config.ts`), or null when it does not say. */',
    '    static String reasonFor(String api) {',
    '        switch (api) {',
    ...Object.entries(reasons).flatMap(([name, reason]) => [`            case "${name}":`, `                return ${javaText(reason)};`]),
    '            default:',
    '                return null;',
    '        }',
    '    }',
    '}',
    '',
  ].join('\n'));

  const manifest = join(main, 'AndroidManifest.xml');
  const components = apis
    .map(({ name }) => join(APIS_FOLDER, name, 'android', 'manifest.xml'))
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, 'utf8'));
  // Given as functions, so that a `$` in what goes in is only a `$`.
  writeFileSync(manifest, readFileSync(manifest, 'utf8')
    .replace(/ *<!-- auwla:permissions.*?-->\r?\n/, () => (
      [...new Set(permissions)].map((name) => `    <uses-permission android:name="${name.includes('.') ? name : `android.permission.${name}`}" />\n`).join('')
    ))
    .replace(/ *<!-- auwla:queries.*?-->\r?\n/, () => {
      const others = [...new Set(apis.flatMap(({ talksTo = [] }) => talksTo))];
      return others.length === 0 ? '' : `    <queries>\n${others.map((name) => `        <package android:name="${name}" />\n`).join('')}    </queries>\n`;
    })
    .replace(/ *<!-- auwla:components.*?-->\r?\n/, () => components.join('')));
}

/** `text` as Java writes one. What is not plain ASCII is written by its number, whatever the PC reads the file as. */
function javaText(text: string): string {
  return JSON.stringify(text).replace(/[^ -~]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** Put the elements the app uses in its project: their classes, and Lynx's libraries they are in. `modules` has the lines for its plugins. */
function writeElements(project: string, elements: readonly NativeElement[], modules: string): void {
  const javaOf = (buildType: string) => join(project, 'app', 'src', buildType, 'java', 'dev', 'auwla', 'host');
  const java = javaOf('main');
  for (const { name } of elements) {
    const folder = join(ELEMENTS_FOLDER, name, 'android');
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      // A folder, `debug` or `release`, has what only that sort of build gets.
      cpSync(join(folder, entry.name), entry.isDirectory() ? javaOf(entry.name) : join(java, entry.name), { recursive: true });
    }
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
    .flatMap(({ library, needs = [], debugNeeds = [] }) => [
      ...[...(library === undefined ? [] : [`org.lynxsdk.lynx:${library}:$lynxVersion`]), ...needs].map((name) => `    implementation("${name}")\n`),
      ...debugNeeds.map((name) => `    debugImplementation("${name}")\n`),
    ])
    .join('');
  // Given as a function, so that the `$` of `$lynxVersion` is only a `$`.
  writeFileSync(gradle, readFileSync(gradle, 'utf8').replace(/ *\/\/ auwla:libraries.*\r?\n/, () => libraries + modules));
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
