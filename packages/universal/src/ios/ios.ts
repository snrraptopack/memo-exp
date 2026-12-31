/**
 * `auwla ios`: the app as an iPhone app of its own, opened in the simulator of a Mac.
 *
 *     auwla ios                     build the app and open it in the simulator; an app with a server is served from this Mac
 *                                   until Ctrl+C
 *     auwla ios --server <url>      the same, on a server that runs somewhere else
 *
 * The app's name, id, icon, colors and server come from its `native.config.ts` (`config.ts`).
 *
 * The iPhone's side is a small app in this package (`ios/App/`): one screen that runs the app's Lynx bundle. This command makes
 * a project of the app's own from it, in `.auwla/ios/` (`ios-project.ts`), and Xcode builds that.
 *
 * Xcode runs on a Mac alone. Elsewhere the project is written, and is ready for one.
 */
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { buildNative, type NativeBuild } from '../build/native-build.ts';
import { checkReasons, readNativeConfig } from '../build/native-config.ts';
import { keepClear, NO_ROOM } from '../commands/phone-app.ts';
import { buildApp, DEFAULT_SERVER_PORT, onDevelopmentServer, run, startServer, untilStopped, type NativeCommandOptions } from '../commands/run-app.ts';
import { questions, writeIosProject, type IosProject } from './ios-project.ts';

/** Where Lynx is kept for all of this Mac's projects, as Xcode would fetch over a gigabyte for each. */
const PACKAGES = join(homedir(), 'Library', 'Caches', 'auwla', 'swift-packages');

/** `auwla ios`. */
export async function runIos(asked: NativeCommandOptions): Promise<number> {
  const asWritten = await readNativeConfig(asked.root);
  const options = onDevelopmentServer(asked, asWritten);
  const isMac = process.platform === 'darwin';
  // What could stop the build is looked at first, as the app's own build takes a while.
  const phone = isMac ? findSimulator() : undefined;
  await buildApp(options);

  // The simulator is on this Mac's network: `localhost` there is this Mac.
  const port = options.port ?? DEFAULT_SERVER_PORT;
  const servedHere = options.server !== undefined && options.serverURL === undefined;
  const serverURL = options.serverURL ?? (servedHere ? `http://localhost:${port}` : asWritten.server);
  const built = await buildNative({
    root: options.root,
    clientEntry: options.clientEntry,
    ...(options.server === undefined ? {} : { server: options.server }),
    ...(serverURL === undefined ? {} : { serverURL }),
    leaveOut: asWritten.leaveOut,
    plugins: asWritten.plugins,
    keepData: asWritten.keepData,
    outDir: join('dist', 'native-ios'),
    // The app around the page has no way of its own for them.
    fontsGo: 'inside',
  });

  checkReasons(asWritten, built.plugins.map(({ name }) => name));

  const settings = keepClear(asWritten, built);
  if (settings.leftNoRoom === true) {
    console.log(`\n${NO_ROOM}`);
  }
  const apis = built.apis.filter(({ swiftClass }) => swiftClass !== undefined);
  if (apis.length > 0) {
    console.log(`\nNative APIs the app uses: ${apis.map(({ title }) => title).join(', ')}`);
  }
  const lacking = notOnIphone(built);
  if (lacking.length > 0) {
    console.log(`\nNot on the iPhone yet, so the app has to do without: ${lacking.join(', ')}`);
  }
  const asks = questions(settings, apis);
  if (asks.length > 0) {
    console.log(`\n${questionLines(asks).join('\n')}`);
  }

  const project = writeIosProject({ root: options.root, settings, bundle: built.bundle, apis });
  const file = join(project.folder, `${project.name}.xcodeproj`);
  if (phone === undefined) {
    console.log([
      '',
      `The iPhone project: ${file}`,
      '',
      'Only a Mac with Xcode can build it. On one, run `auwla ios` in this folder, and the app opens in the simulator.',
    ].join('\n'));
    return 0;
  }

  const app = await buildIosApp(project, phone);
  console.log(`\nThe iPhone project, to open in Xcode: ${file}`);

  const server = servedHere ? await startServer({ ...options, port }, 'localhost') : undefined;
  process.once('exit', () => server?.stop());
  try {
    openInSimulator(phone, app, project.id);
  } catch (error) {
    server?.stop();
    throw error;
  }
  console.log(`\nThe app is open in the simulator (${phone.name}).`);
  if (server === undefined) {
    return 0;
  }
  console.log(`It is on this Mac's server: ${server.url}/ (open it in a browser too). Press Ctrl+C to stop.\n`);
  return await untilStopped(server);
}

/** What the app uses that an iPhone app of ours does not have yet, as an app calls it. */
export function notOnIphone({ apis, elements, plugins }: Pick<NativeBuild, 'apis' | 'elements' | 'plugins'>): string[] {
  return [
    ...apis.filter(({ name, javaClass, swiftClass }) => javaClass !== undefined && swiftClass === undefined && name !== 'plugins').map(({ title }) => title),
    ...elements.filter(({ notOnIphone: isMissing }) => isMissing === true).map(({ title }) => title),
    ...plugins.map(({ name }) => `the plugin ${name}`),
  ];
}

/** What the iPhone asks the person, for a developer to see what is said in the app's name. */
export function questionLines(asks: ReturnType<typeof questions>): string[] {
  const without = asks.filter(({ isOwn }) => !isOwn);
  return [
    'The iPhone asks the person, and says why:',
    ...asks.map(({ title, reason }) => `  ${title}: "${reason}"`),
    ...(without.length === 0 ? [] : [
      `Say it in your own words in native.config.ts: reasons: { ${without.map(({ name }) => `${name}: '…'`).join(', ')} }. The App Store sends back an app whose reason does not say what it is for.`,
    ]),
  ];
}

// ---- Building it ----------------------------------------------------------------------------------

/** Build the app for the simulator, and give where it is. */
async function buildIosApp({ folder, name }: IosProject, phone: Simulator): Promise<string> {
  console.log('\nBuilding the iPhone app. The first time, this downloads Lynx, which takes a few minutes.\n');
  const code = await run('xcodebuild', [
    'build',
    // Only what is wrong. Lynx's own headers have pages of warnings, which say nothing of the app.
    '-quiet',
    'GCC_WARN_INHIBIT_ALL_WARNINGS=YES',
    'SWIFT_SUPPRESS_WARNINGS=YES',
    '-project',
    `${name}.xcodeproj`,
    '-scheme',
    name,
    '-configuration',
    'Debug',
    '-destination',
    `id=${phone.id}`,
    '-derivedDataPath',
    'build',
    '-clonedSourcePackagesDirPath',
    PACKAGES,
    // A simulator takes an app that nobody has signed.
    'CODE_SIGNING_ALLOWED=NO',
  ], folder);
  if (code !== 0) {
    throw new Error('auwla: the iPhone build failed; Xcode says why above.');
  }
  return join(folder, 'build', 'Build', 'Products', 'Debug-iphonesimulator', `${name}.app`);
}

// ---- The simulator --------------------------------------------------------------------------------

export interface Simulator {
  readonly id: string;
  readonly name: string;
}

/** The simulator to open the app in, or what to do on a Mac without one. */
function findSimulator(): Simulator {
  const version = spawnSync('xcodebuild', ['-version'], { encoding: 'utf8' });
  if (version.status !== 0) {
    throw new Error('auwla: building an iPhone app needs Xcode. Install it from the App Store and open it once. If it is there already, say so to the Mac: `sudo xcode-select -s /Applications/Xcode.app`.');
  }
  const listed = spawnSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const phone = listed.status === 0 ? chosenSimulator(listed.stdout) : undefined;
  if (phone === undefined) {
    throw new Error('auwla: this Mac has no iPhone simulator. Get one with `xcodebuild -downloadPlatform iOS`, and run this again.');
  }
  return phone;
}

/** The iPhone to use of those `simctl list` gives: one that is started, or else a usual one of the newest iOS. */
export function chosenSimulator(list: string): Simulator | undefined {
  const { devices } = JSON.parse(list) as { devices: Readonly<Record<string, readonly { udid: string; name: string; state: string }[]>> };
  const phones = Object.entries(devices).flatMap(([system, all]) => {
    // `com.apple.CoreSimulator.SimRuntime.iOS-26-1`
    const [, major, minor] = /\.iOS-(\d+)-(\d+)/.exec(system) ?? [];
    return major === undefined ? [] : all
      .filter(({ name }) => name.startsWith('iPhone'))
      .map(({ udid, name, state }) => ({ id: udid, name, isOpen: state === 'Booted', version: Number(major) * 1000 + Number(minor) }));
  });
  const newest = Math.max(...phones.map(({ version }) => version));
  const ofNewest = phones.filter(({ version }) => version === newest);
  const chosen = phones.find(({ isOpen }) => isOpen) ?? ofNewest.find(({ name }) => /^iPhone \d+$/.test(name)) ?? ofNewest[0];
  return chosen === undefined ? undefined : { id: chosen.id, name: chosen.name };
}

/** Start the simulator if it is not, and open the app in it. */
function openInSimulator({ id: phone }: Simulator, app: string, id: string): void {
  // Starts it, and waits until it can take an app.
  simctl('bootstatus', phone, '-b');
  // Its window. A Mac without a screen has none, and needs none.
  spawnSync('open', ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', phone]);
  simctl('install', phone, app);
  simctl('launch', '--terminate-running-process', phone, id);
}

function simctl(...args: string[]): void {
  const done = spawnSync('xcrun', ['simctl', ...args], { encoding: 'utf8' });
  if (done.status !== 0) {
    throw new Error(`auwla: \`xcrun simctl ${args.join(' ')}\` failed: ${`${done.stderr ?? ''}`.trim()}`);
  }
}
