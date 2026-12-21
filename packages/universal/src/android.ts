/**
 * `auwla android`: the app as an Android app of its own, an APK, installed and opened on the phone
 * connected by USB.
 *
 *     auwla android                     build the APK, install it and open it; an app with a server
 *                                       is served from this PC, over the cable, until Ctrl+C
 *     auwla android --server <url>      the same, on a server that runs somewhere else
 *     auwla android --setup             install the Android tools this needs, once
 *
 * The Android side is a small project in this package (`android/`): one screen that runs the app's
 * Lynx bundle. This command copies it into the app's `.auwla/android/`, puts the bundle and the
 * app's name in it, and builds it with Gradle, which the project's wrapper downloads the first
 * time.
 *
 * It needs Java and the Android SDK, and not Android Studio. Neither needs administrator rights.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildNative } from './native-build.ts';
import { appName, buildApp, DEFAULT_SERVER_PORT, run, startServer, type NativeCommandOptions } from './run-app.ts';

/** What `auwla android` takes besides. */
export interface AndroidOptions extends NativeCommandOptions {
  /** The app's server where it is deployed. Without it, the app uses one started on this PC. */
  readonly serverURL?: string;
  /** Log the phone's requests and sockets to its system log (`adb logcat`). */
  readonly logNetwork?: boolean;
}

/** The Android project this package ships. */
const ANDROID_PROJECT = fileURLToPath(new URL('../android', import.meta.url));

/** The Android app's screen (`android/app/src/main/AndroidManifest.xml`). */
const MAIN_ACTIVITY = 'dev.auwla.host.MainActivity';

/** The Java versions the project's Gradle runs on (`gradle-wrapper.properties`). */
const OLDEST_JAVA = 17;
const NEWEST_JAVA = 24;

/** The parts of the Android SDK a build uses: `adb`, and what `compileSdk = 34` compiles with. */
const SDK_PACKAGES = ['platform-tools', 'platforms;android-34', 'build-tools;34.0.0'];

/** Where Google lists the SDK's command line tools, for when their download moves. */
const SDK_TOOLS_PAGE = 'https://developer.android.com/studio#command-line-tools-only';

/** `auwla android`: build the app's APK, and run it on the connected phone. */
export async function runAndroid(options: AndroidOptions): Promise<number> {
  // Checked first, as the app's own build takes a while and is no use without them.
  const java = findJava();
  const sdk = findSdk();
  if (sdk === undefined) {
    throw new Error([
      'auwla: the Android SDK is not on this PC. Install the parts this needs, without Android Studio or administrator rights:',
      '  auwla android --setup',
      'If you have it somewhere already, set ANDROID_HOME to its folder.',
    ].join('\n'));
  }

  await buildApp(options);

  // Over the cable, the phone reaches this PC's port at its own `localhost` (`adb reverse`).
  const port = options.port ?? DEFAULT_SERVER_PORT;
  const servedHere = options.server !== undefined && options.serverURL === undefined;
  const serverURL = options.serverURL ?? (servedHere ? `http://localhost:${port}` : undefined);

  const { bundle } = await buildNative({
    root: options.root,
    clientEntry: options.clientEntry,
    ...(options.server === undefined ? {} : { server: options.server }),
    ...(serverURL === undefined ? {} : { serverURL }),
    networkLog: options.logNetwork === true,
    outDir: join('dist', 'native-android'),
  });

  const name = appName(options.root);
  const project = writeProject({ root: options.root, name, bundle, sdk });
  console.log('\nBuilding the Android app. The first time, this downloads Gradle and Lynx, which takes a few minutes.\n');
  const code = await run(java, [
    '-classpath',
    join(project, 'gradle', 'wrapper', 'gradle-wrapper.jar'),
    'org.gradle.wrapper.GradleWrapperMain',
    'assembleDebug',
  ], project);
  if (code !== 0) {
    throw new Error('auwla: the Android build failed; Gradle says why above.');
  }

  const apk = join(options.root, 'dist', `${name}.apk`);
  copyFileSync(join(project, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'), apk);
  console.log(`\nThe Android app: ${apk}`);

  return await openOnPhone({ adb: join(sdk, 'platform-tools', executable('adb')), apk, name, options, port, servedHere });
}

/** Install the APK on the connected phone and open it, with the app's server when it runs here. */
async function openOnPhone({ adb, apk, name, options, port, servedHere }: {
  readonly adb: string;
  readonly apk: string;
  readonly name: string;
  readonly options: AndroidOptions;
  readonly port: number;
  readonly servedHere: boolean;
}): Promise<number> {
  if (!existsSync(adb)) {
    throw new Error('auwla: the Android SDK has no adb, which installs the app on a phone. Run `auwla android --setup`.');
  }

  const listed = spawnSync(adb, ['devices'], { encoding: 'utf8', windowsHide: true });
  const phones = connectedPhones(listed.stdout ?? '');
  const phone = phones.find(({ state }) => state === 'device');
  if (phone === undefined) {
    console.log(phones.some(({ state }) => state === 'unauthorized')
      ? 'The phone has not allowed this PC yet: unlock it, accept "Allow USB debugging", and run this again.'
      : 'No phone is connected. Connect one by USB with USB debugging on, and run this again to install and open the app.');
    if (servedHere) {
      console.log("This APK reaches the app's server through a cable to this PC. For one that works anywhere, name the deployed server: `auwla android --server <url>`.");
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
    await onPhone('shell', 'am', 'start', '-n', `${applicationId(name)}/${MAIN_ACTIVITY}`);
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
export function writeProject({ root, name, bundle, sdk }: {
  readonly root: string;
  readonly name: string;
  readonly bundle: string;
  readonly sdk: string;
}): string {
  const project = join(root, '.auwla', 'android');
  // The sources are written anew, so a file this package no longer has does not linger.
  rmSync(join(project, 'app', 'src'), { recursive: true, force: true });
  cpSync(ANDROID_PROJECT, project, { recursive: true });

  const assets = join(project, 'app', 'src', 'main', 'assets');
  mkdirSync(assets, { recursive: true });
  copyFileSync(bundle, join(assets, 'app.bundle'));

  writeFileSync(join(project, 'auwla.properties'), properties({
    applicationId: applicationId(name),
    appName: name,
    versionCode: '1',
    versionName: '1.0',
  }));
  writeFileSync(join(project, 'local.properties'), properties({ 'sdk.dir': sdk }));
  return project;
}

/**
 * The app's id on the phone, which names one app among all others: `dev.auwla.app.<name>`. Each
 * part of an id is lowercase letters, digits and `_`, and starts with a letter.
 */
export function applicationId(name: string): string {
  const plain = name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  return `dev.auwla.app.${/^[a-z]/.test(plain) ? plain : `app_${plain}`}`;
}

/** A Java properties file. A backslash, as in a Windows path, starts an escape there. */
function properties(values: Readonly<Record<string, string>>): string {
  return Object.entries(values)
    .map(([key, value]) => `${key}=${value.replaceAll('\\', '\\\\')}\n`)
    .join('');
}

// ---- Java and the Android SDK ----------------------------------------------------------------

/** Java's command, once its version is one the build runs on. */
function findJava(): string {
  const home = process.env.JAVA_HOME;
  const fromHome = home === undefined || home === '' ? undefined : join(home, 'bin', executable('java'));
  const java = fromHome !== undefined && existsSync(fromHome) ? fromHome : 'java';

  // Java prints its version on its error output.
  const result = spawnSync(java, ['-version'], { encoding: 'utf8', windowsHide: true });
  const version = result.error === undefined ? javaVersion(result.stderr) : undefined;
  if (version === undefined) {
    throw new Error(`auwla: building an Android app needs Java ${OLDEST_JAVA} to ${NEWEST_JAVA}, and \`java\` was not found. Install a JDK, such as https://adoptium.net (its .zip needs no administrator rights), and set JAVA_HOME to its folder.`);
  }
  if (version < OLDEST_JAVA || version > NEWEST_JAVA) {
    throw new Error(`auwla: building an Android app needs Java ${OLDEST_JAVA} to ${NEWEST_JAVA}, and this is Java ${version} (${java}). Set JAVA_HOME to the folder of a JDK in that range.`);
  }
  return java;
}

/** The main version in what `java -version` prints: 21 for `openjdk version "21.0.5"`. */
export function javaVersion(output: string): number | undefined {
  const match = /version "(\d+)(?:\.(\d+))?/.exec(output);
  if (match === null) {
    return undefined;
  }
  // Java 8 and older call themselves 1.8.
  return Number(match[1] === '1' && match[2] !== undefined ? match[2] : match[1]);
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
 * `auwla android --setup`: install the parts of the Android SDK a build needs, in the user's own
 * folder. Google's `sdkmanager` does it, and asks the person to read and accept its terms.
 */
export async function setUpAndroid(): Promise<number> {
  // `sdkmanager` runs on Java too.
  findJava();
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || defaultSdkFolder();
  const tools = join(sdk, 'cmdline-tools', 'latest');
  const sdkmanager = join(tools, 'bin', process.platform === 'win32' ? 'sdkmanager.bat' : 'sdkmanager');
  if (!existsSync(sdkmanager)) {
    await downloadTools(sdk, tools);
  }

  console.log(`\nInstalling into ${sdk}. Google asks you to accept its terms: answer y to do so.\n`);
  const code = await runScript(sdkmanager, [`--sdk_root=${sdk}`, ...SDK_PACKAGES], sdk);
  if (code !== 0 || !existsSync(join(sdk, 'licenses')) || !existsSync(join(sdk, 'platform-tools'))) {
    throw new Error('auwla: the Android tools were not installed. Run `auwla android --setup` again; it continues where it stopped.');
  }
  console.log('\nThe Android tools are ready. Connect a phone by USB and run `auwla android`.');
  return 0;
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
function runScript(script: string, args: readonly string[], cwd: string): Promise<number> {
  if (process.platform !== 'win32') {
    return run(script, args, cwd);
  }
  // The command prompt takes one line, with the whole of it in quotes besides each part's own.
  const line = [script, ...args].map((part) => `"${part}"`).join(' ');
  return run(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], cwd, { windowsVerbatimArguments: true });
}

/** A program's file name on this system. */
function executable(name: string): string {
  return process.platform === 'win32' ? `${name}.exe` : name;
}
