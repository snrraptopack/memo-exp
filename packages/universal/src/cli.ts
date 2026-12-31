/**
 * `auwla desktop` and `auwla phone`: an app built with `universal: true`, opened in a desktop
 * window or on a phone; and `auwla android` and `auwla ios`, the app as one of its own (`android.ts`, `ios.ts`).
 * `@auwla/vite`'s command line hands these commands here
 * (`packages/vite/src/cli.ts`), with where the app is.
 *
 *     auwla desktop                 build the app, start its server, open it in a desktop window
 *     auwla desktop --server <url>  the same, on the app's deployed server
 *     auwla desktop --release       make an app of it that people install (`desktop-release.ts`)
 *     auwla phone                   build the app, start its server, and serve its bundle to Lynx
 *                                   Explorer on a phone, with a QR code to scan
 *
 * Both build the app the way `auwla build` does (its web build, its server and its Lynx bundle),
 * by running `auwla build` itself, and start the built server the way `auwla start` does. The
 * desktop window is Lynxtron's (`desktop/desktop.js`); the phone runs the bundle in Lynx Explorer.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { releaseDesktop } from './desktop/desktop-release.ts';
import { runReported } from './desktop/desktop-report.ts';
import { lynxtronCommandLine } from './desktop/lynxtron.ts';
import { windowOf } from './desktop/window-settings.ts';
import { buildNative } from './build/native-build.ts';
import { readNativeConfig } from './build/native-config.ts';
import { DESKTOP_HOST, IOS_ICON } from './package-folders.ts';
import { appName, buildApp, DEFAULT_SERVER_PORT, onDevelopmentServer, startServer, type NativeCommandOptions } from './commands/run-app.ts';

export { runAndroid, type AndroidOptions } from './android/android.ts';
export { runIos } from './ios/ios.ts';
export type { NativeCommandOptions } from './commands/run-app.ts';

/** What `auwla desktop` takes besides. */
export interface DesktopOptions extends NativeCommandOptions {
  /** Make an app of it that people install, on the app's deployed server. */
  readonly release?: boolean;
}

/** What `auwla phone` takes besides. */
export interface PhoneOptions extends NativeCommandOptions {
  /** The PC's address the phone reaches it by: `localhost` over USB (`adb reverse`). */
  readonly ip?: string;
  /** Log the phone's requests and sockets to its system log (`adb logcat`). */
  readonly logNetwork?: boolean;
}

/** The port the phone fetches the bundle from. A fixed one, so a QR code scanned before still works. */
const BUNDLE_PORT = 3000;

/** `auwla desktop`: build the app, start its server unless it is told of a deployed one, and open it in a desktop window. */
export async function runDesktop(asked: DesktopOptions): Promise<number> {
  const settings = await readNativeConfig(asked.root);
  if (asked.release === true) {
    return await releaseDesktop(asked, settings);
  }
  const options = onDevelopmentServer(asked, settings);
  await buildApp(options);
  const bundle = join(options.root, 'dist', 'native', 'app.bundle');

  const startsServer = options.server !== undefined && options.serverURL === undefined;
  const server = startsServer ? await startServer(options, 'localhost') : undefined;
  const serverURL = options.serverURL ?? server?.url;
  // Ctrl+C reaches the window and the server too, but a command stopped another way leaves no
  // server behind either.
  const stop = () => {
    server?.stop();
    process.exit(130);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const lynxtron = lynxtronCommandLine(join(options.root, 'package.json'));
    return await runReported(process.execPath, [
      lynxtron,
      DESKTOP_HOST,
      '--bundle',
      bundle,
      '--name',
      appName(options.root),
      '--window',
      // The program that opens the app is Lynxtron's own, and would show its icon.
      JSON.stringify({ ...windowOf(settings), icon: settings.icon ?? IOS_ICON }),
      ...(serverURL === undefined ? [] : ['--server', serverURL]),
    ], options.root);
  } finally {
    server?.stop();
  }
}

/**
 * `auwla phone`: build the app, start its server, and serve its bundle to Lynx Explorer on a phone
 * on the same network, or over USB (`--ip localhost` with `adb reverse`). Runs until Ctrl+C.
 */
export async function runPhone(asked: PhoneOptions): Promise<void> {
  const addresses = networkAddresses();
  const ip = asked.ip ?? addresses[0]?.address;
  if (ip === undefined) {
    throw new Error('auwla: this PC has no network address a phone could reach. Connect it to Wi-Fi, or use a USB cable with `--ip localhost` (see below).');
  }

  const settings = await readNativeConfig(asked.root);
  const { leaveOut, plugins, keepData } = settings;
  const options = onDevelopmentServer(asked, settings);
  await buildApp(options);
  const serverPort = options.port ?? DEFAULT_SERVER_PORT;
  const startsServer = options.server !== undefined && options.serverURL === undefined;
  const serverURL = options.serverURL ?? (startsServer ? `http://${ip}:${serverPort}` : undefined);

  // The phone's bundle is built again with the app's server in it, as Lynx Explorer has no way to
  // tell the page where its server is.
  const { bundle } = await buildNative({
    root: options.root,
    clientEntry: options.clientEntry,
    ...(options.server === undefined ? {} : { server: options.server }),
    ...(serverURL === undefined ? {} : { serverURL }),
    networkLog: options.logNetwork === true,
    leaveOut,
    plugins,
    keepData,
    outDir: join('dist', 'native-phone'),
    // It is given the bundle, and no files beside it.
    fontsGo: 'inside',
  });

  const server = startsServer ? await startServer({ ...options, port: serverPort }, ip) : undefined;
  process.on('exit', () => server?.stop());
  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));

  await serveBundle(bundle);

  const url = `http://${ip}:${BUNDLE_PORT}/app.bundle`;
  const { default: qrcode } = await import('qrcode-terminal');
  console.log('\nScan this with Lynx Explorer to open the app:\n');
  qrcode.generate(url, { small: true });
  console.log(`\n${url}`);
  if (serverURL !== undefined) {
    console.log(`The app's server: ${serverURL}/ (open it in a browser too)`);
  }

  // The other addresses, in case the phone is on another of the PC's networks.
  const others = addresses.filter(({ address }) => address !== ip);
  if (others.length > 0) {
    console.log("\nIf the phone can't connect, the PC's other addresses are:");
    for (const { adapter, address } of others) {
      console.log(`  ${address.padEnd(15)}  ${adapter}    auwla phone --ip ${address}`);
    }
  }
  console.log([
    '',
    'The phone must be on the same Wi-Fi as this PC. Over a USB cable instead, forward the ports',
    `and use \`--ip localhost\`: adb reverse tcp:${BUNDLE_PORT} tcp:${BUNDLE_PORT}${!startsServer ? '' : ` and adb reverse tcp:${serverPort} tcp:${serverPort}`}.`,
    'Press Ctrl+C to stop.',
    '',
  ].join('\n'));
}

/** Serve `bundle` as `/app.bundle` on every network adapter, for the phone to fetch. */
function serveBundle(bundle: string): Promise<void> {
  const server = createServer((request, response) => {
    if (request.url?.split('?')[0] !== '/app.bundle' || !existsSync(bundle)) {
      response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found: the bundle is at /app.bundle.');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': statSync(bundle).size });
    createReadStream(bundle).pipe(response);
  });

  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      // On Windows a port another program holds answers `EACCES` as often as `EADDRINUSE`, and
      // so does a port Windows keeps for itself (Hyper-V, WSL).
      if (error.code === 'EADDRINUSE' || error.code === 'EACCES') {
        reject(new Error([
          `auwla: port ${BUNDLE_PORT} on this PC is taken, so the bundle cannot be served on it.`,
          'See what holds it (no administrator rights needed):',
          `  Get-NetTCPConnection -LocalPort ${BUNDLE_PORT} -State Listen | ForEach-Object { Get-Process -Id $_.OwningProcess }`,
          'If nothing holds it, Windows may keep the port for itself:',
          '  netsh interface ipv4 show excludedportrange protocol=tcp',
        ].join('\n')));
      } else {
        reject(error);
      }
    });
    server.listen(BUNDLE_PORT, '0.0.0.0', () => resolve());
  });
}

/**
 * The PC's IPv4 addresses on its networks, the likeliest Wi-Fi one first.
 *
 * A Windows PC often has several: Wi-Fi or Ethernet, plus virtual adapters for WSL, Hyper-V,
 * VirtualBox or Docker, which a phone can't reach. Adapters named like Wi-Fi come first, virtual
 * ones last, and among the rest home-network ranges (192.168.x.x, then 10.x.x.x) come first.
 */
function networkAddresses(): { adapter: string; address: string }[] {
  const found: { adapter: string; address: string }[] = [];
  for (const [adapter, addresses] of Object.entries(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) {
        found.push({ adapter, address: address.address });
      }
    }
  }
  return found.sort((first, second) => rank(first) - rank(second));
}

/** Lower is likelier to be the network the phone is on. */
function rank({ adapter, address }: { adapter: string; address: string }): number {
  const name = adapter.toLowerCase();
  if (/wi-?fi|wlan|wireless/.test(name)) return 0;
  if (/vethernet|virtualbox|vmware|docker|wsl|hyper-v|loopback|tailscale|zerotier/.test(name)) return 4;
  if (address.startsWith('192.168.')) return 1;
  if (address.startsWith('10.')) return 2;
  return 3;
}
