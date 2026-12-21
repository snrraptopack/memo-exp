/**
 * `auwla desktop` and `auwla phone`: an app built with `universal: true`, opened in a desktop
 * window or on a phone. `@auwla/vite`'s command line hands these commands here
 * (`packages/vite/src/cli.ts`), with where the app is.
 *
 *     auwla desktop                 build the app, start its server, open it in a desktop window
 *     auwla phone                   build the app, start its server, and serve its bundle to Lynx
 *                                   Explorer on a phone, with a QR code to scan
 *
 * Both build the app the way `auwla build` does (its web build, its server and its Lynx bundle),
 * by running `auwla build` itself, and start the built server the way `auwla start` does. The
 * desktop window is Lynxtron's (`hosts/desktop.js`); the phone runs the bundle in Lynx Explorer.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { basename, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lynxtronCommandLine } from './lynxtron.ts';
import { buildNative } from './native-build.ts';

/** Where the app is, and how to run Auwla's own command line on it. */
export interface NativeCommandOptions {
  /** The project's folder. */
  readonly root: string;
  /** The browser's entry and the server's, as the app's Vite config names them. */
  readonly clientEntry: string;
  readonly server?: { readonly entry: string; readonly folder?: string };
  /** `@auwla/vite`'s command line (`dist/cli.js`), and the arguments that find the app's config. */
  readonly commandLine: string;
  readonly configArguments: readonly string[];
  /** The app server's port. */
  readonly port?: number;
}

/** What `auwla phone` takes besides. */
export interface PhoneOptions extends NativeCommandOptions {
  /** The PC's address the phone reaches it by: `localhost` over USB (`adb reverse`). */
  readonly ip?: string;
  /** Log the phone's requests and sockets to its system log (`adb logcat`). */
  readonly logNetwork?: boolean;
}

/** The desktop host's window script, run by Lynxtron. */
const DESKTOP_HOST = fileURLToPath(new URL('../hosts/desktop.js', import.meta.url));

/** The port the app's server listens on when the command line names none. */
const DEFAULT_SERVER_PORT = 3001;

/** The port the phone fetches the bundle from. A fixed one, so a QR code scanned before still works. */
const BUNDLE_PORT = 3000;

/** `auwla desktop`: build the app, start its server, and open it in a desktop window. */
export async function runDesktop(options: NativeCommandOptions): Promise<number> {
  await buildApp(options);
  const bundle = join(options.root, 'dist', 'native', 'app.bundle');

  const server = options.server === undefined ? undefined : await startServer(options, 'localhost');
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
    return await run(process.execPath, [
      lynxtron,
      DESKTOP_HOST,
      '--bundle',
      bundle,
      '--name',
      appName(options.root),
      ...(server === undefined ? [] : ['--server', server.url]),
    ], options.root);
  } finally {
    server?.stop();
  }
}

/**
 * `auwla phone`: build the app, start its server, and serve its bundle to Lynx Explorer on a phone
 * on the same network, or over USB (`--ip localhost` with `adb reverse`). Runs until Ctrl+C.
 */
export async function runPhone(options: PhoneOptions): Promise<void> {
  const addresses = networkAddresses();
  const ip = options.ip ?? addresses[0]?.address;
  if (ip === undefined) {
    throw new Error('auwla: this PC has no network address a phone could reach. Connect it to Wi-Fi, or use a USB cable with `--ip localhost` (see below).');
  }

  await buildApp(options);
  const serverPort = options.port ?? DEFAULT_SERVER_PORT;
  const serverURL = options.server === undefined ? undefined : `http://${ip}:${serverPort}`;

  // The phone's bundle is built again with the app's server in it, as Lynx Explorer has no way to
  // tell the page where its server is.
  const { bundle } = await buildNative({
    root: options.root,
    clientEntry: options.clientEntry,
    ...(options.server === undefined ? {} : { server: options.server }),
    ...(serverURL === undefined ? {} : { serverURL }),
    networkLog: options.logNetwork === true,
    outDir: join('dist', 'native-phone'),
  });

  const server = options.server === undefined ? undefined : await startServer({ ...options, port: serverPort }, ip);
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
    `and use \`--ip localhost\`: adb reverse tcp:${BUNDLE_PORT} tcp:${BUNDLE_PORT}${serverURL === undefined ? '' : ` and adb reverse tcp:${serverPort} tcp:${serverPort}`}.`,
    'Press Ctrl+C to stop.',
    '',
  ].join('\n'));
}

/** `auwla build` on the app: its web build, its server and its Lynx bundle. */
async function buildApp(options: NativeCommandOptions): Promise<void> {
  const code = await run(process.execPath, [options.commandLine, 'build', ...options.configArguments], options.root);
  if (code !== 0) {
    throw new Error('auwla: the build failed, so there is no app to open.');
  }
}

/** A server started for the app, and how to stop it. */
interface StartedServer {
  readonly url: string;
  stop(): void;
}

/**
 * Start the app's built server (`auwla start`) and wait until it answers. `host` is the name its
 * URL uses: `localhost` for the desktop, the PC's address for a phone.
 */
async function startServer(options: NativeCommandOptions, host: string): Promise<StartedServer> {
  const port = options.port ?? DEFAULT_SERVER_PORT;
  const child = spawn(process.execPath, [options.commandLine, 'start', ...options.configArguments, '--port', String(port)], {
    cwd: options.root,
    stdio: 'inherit',
    windowsHide: true,
  });

  let exited = false;
  child.once('exit', () => {
    exited = true;
  });

  // Wait for the server's first answer, of any kind.
  const local = `http://localhost:${port}`;
  const started = Date.now();
  while (true) {
    if (exited) {
      throw new Error(`auwla: the app's server stopped as it started. If it said port ${port} is in use, give another: \`--port <number>\`.`);
    }
    try {
      await fetch(`${local}/`);
      break;
    } catch {
      // Not listening yet.
    }
    if (Date.now() - started > 30_000) {
      stopChild(child);
      throw new Error(`auwla: the app's server did not answer on port ${port} within 30 seconds.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  return {
    url: `http://${host}:${port}`,
    stop: () => stopChild(child),
  };
}

/**
 * Stop a child process. On Windows a child keeps running after its parent ends unless it is
 * stopped, so every way out of a command stops its server.
 */
function stopChild(child: ChildProcess): void {
  if (child.exitCode === null) {
    child.kill();
  }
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

/**
 * The app's name, for its window and its saved values' file (`<name>.storage.json`): its
 * package's name without a scope, or the project folder's name when it has no package. Two apps
 * with different names never share a file.
 */
function appName(root: string): string {
  const packageFile = join(root, 'package.json');
  let name: string | undefined;
  if (existsSync(packageFile)) {
    try {
      name = (JSON.parse(readFileSync(packageFile, 'utf8')) as { name?: string }).name;
    } catch {
      // A package file that doesn't parse names nothing; the folder's name is used below.
    }
  }

  // Only letters, digits, `.`, `_` and `-` go in a file name, the rest become `-`.
  const plain = (name ?? basename(resolvePath(root))).replace(/^@[^/]+\//, '').replace(/[^\w.-]+/g, '-');
  return plain === '' || plain === '-' ? 'app' : plain;
}

/** Run a command, showing its output, and give its exit code. */
function run(command: string, args: readonly string[], cwd: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  });
}
