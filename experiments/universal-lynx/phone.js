/**
 * Serve the built apps to a phone on the same Wi-Fi, and print a QR code that Lynx Explorer
 * scans to open one.
 *
 *     npm run phone                          build, serve, and show the todo app's QR code
 *     npm run phone -- --app counter         the counter's QR code instead
 *     npm run phone -- --app places          the travel list's
 *     npm run phone -- --app huddle          the chat app, with its server running on this PC
 *     npm run phone -- --log-network         log each request and response part to the phone's
 *                                            system log (adb logcat), to see what its network does
 *     npm run phone -- --ip 192.168.1.23     use this address of the PC, when the one picked
 *                                            isn't the Wi-Fi one
 *
 * The phone reaches the PC by the PC's address on the local network, so the server listens on
 * every network adapter (`0.0.0.0`), and the QR code holds that address. The bundles are the
 * same ones the desktop host loads (`dist/<app>.bundle`).
 *
 * Huddle also needs its server. This script starts it (`dist/server.js` of the web build, with
 * Bun) on the same address, and builds the bundles again with that server's URL in them
 * (`AUWLA_SERVER`), since Lynx Explorer has no way to tell the page where its server is.
 *
 * https://lynxjs.org/guide/start/quick-start.html
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRsbuild, loadConfig } from '@rsbuild/core';
import qrcode from 'qrcode-terminal';

/** The port the phone connects to. A fixed one, so a QR code scanned before still works. */
const PORT = 3000;

/** The port of Huddle's server, next to the bundles' one. */
const HUDDLE_PORT = 3001;

/** Huddle's server, from the web build (`bun run huddle:build` at the repository root). */
const HUDDLE_SERVER = fileURLToPath(new URL('../../packages/universal/tests/fixtures/huddle/dist/server.js', import.meta.url));

const APPS = ['todo', 'counter', 'places', 'huddle'];

const appName = argumentAfter('--app') ?? 'todo';
if (!APPS.includes(appName)) {
  console.error(`Unknown app "${appName}". Choose one of: ${APPS.join(', ')}.`);
  process.exit(1);
}

function argumentAfter(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

/**
 * The PC's IPv4 addresses on its networks, the likeliest Wi-Fi one first.
 *
 * A Windows PC often has several: Wi-Fi or Ethernet, plus virtual adapters for WSL, Hyper-V,
 * VirtualBox or Docker, which a phone can't reach. Adapters named like Wi-Fi come first, virtual
 * ones last, and among the rest home-network ranges (192.168.x.x, then 10.x.x.x) come first.
 */
function networkAddresses() {
  const found = [];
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
function rank({ adapter, address }) {
  const name = adapter.toLowerCase();

  if (/wi-?fi|wlan|wireless/.test(name)) {
    return 0;
  }
  if (/vethernet|virtualbox|vmware|docker|wsl|hyper-v|loopback|tailscale|zerotier/.test(name)) {
    return 4;
  }
  if (address.startsWith('192.168.')) {
    return 1;
  }
  if (address.startsWith('10.')) {
    return 2;
  }
  return 3;
}

const addresses = networkAddresses();
const chosen = argumentAfter('--ip') ?? addresses[0]?.address;
if (chosen === undefined) {
  console.error('This PC has no network address a phone could reach. Connect it to Wi-Fi first.');
  process.exit(1);
}

// For Huddle, start its server on this PC, and name it to the bundles. The config reads
// `AUWLA_SERVER` and `AUWLA_NETWORK_LOG` when it loads, so this comes before `loadConfig`.
if (appName === 'huddle') {
  startHuddleServer();
  process.env.AUWLA_SERVER = `http://${chosen}:${HUDDLE_PORT}`;
}

const logNetwork = process.argv.includes('--log-network');
if (logNetwork) {
  process.env.AUWLA_NETWORK_LOG = '1';
}

// Serve `dist/` with the experiment's own Rsbuild config, listening on every adapter. Rsbuild's
// own list of URLs is left out: the QR code and the lines below replace it.
const root = fileURLToPath(new URL('.', import.meta.url));
const { content: config } = await loadConfig({ cwd: root });
const rsbuild = await createRsbuild({
  cwd: root,
  rsbuildConfig: {
    ...config,
    server: { ...config.server, host: '0.0.0.0', port: PORT, strictPort: true, printUrls: false },
  },
});

// `npm run phone` built the bundles without a server or the network log; they are built again
// with them.
if (appName === 'huddle' || logNetwork) {
  await rsbuild.build();
}

// The bundles' server. When the port is taken, say which and how to free it, rather than leave
// Node's stack trace as the only clue.
try {
  await rsbuild.preview();
} catch (error) {
  // Node's own errors (`EADDRINUSE`, and on Windows often `EACCES`), or Rsbuild's when its
  // check finds the port taken ("Failed to find an available port").
  const portTaken = error?.code === 'EADDRINUSE'
    || error?.code === 'EACCES'
    || /available port/.test(String(error?.message));
  if (portTaken) {
    console.error(portTakenMessage(PORT, 'the bundles cannot be served on it'));
    process.exit(1);
  }
  throw error;
}

/**
 * What to do when `port` cannot be listened on; `consequence` says what that stops. On Windows a
 * port another program holds answers `EACCES` as often as `EADDRINUSE`, and so does a port
 * Windows keeps for itself (Hyper-V, WSL).
 */
function portTakenMessage(port, consequence) {
  return [
    `Port ${port} on this PC is taken, so ${consequence}.`,
    'See what holds it (no administrator rights needed):',
    `  Get-NetTCPConnection -LocalPort ${port} -State Listen | ForEach-Object { Get-Process -Id $_.OwningProcess }`,
    'Stop that program (Ctrl+C in its terminal, or Stop-Process -Id <its Id>), then run this again.',
    'If nothing holds it, Windows may keep the port for itself:',
    '  netsh interface ipv4 show excludedportrange protocol=tcp',
  ].join('\n');
}

/**
 * Run Huddle's server with Bun, listening on every adapter (Bun's default) at `HUDDLE_PORT`, and
 * stop it when this script stops.
 */
function startHuddleServer() {
  if (!existsSync(HUDDLE_SERVER)) {
    console.error("Huddle's server is not built. Run `bun run huddle:build` at the repository root first.");
    process.exit(1);
  }

  const server = spawn('bun', [HUDDLE_SERVER], {
    env: { ...process.env, PORT: String(HUDDLE_PORT) },
    stdio: 'inherit',
  });
  server.on('error', (error) => {
    console.error(`Huddle's server did not start (${error.message}). Is Bun installed and on the PATH?`);
    process.exit(1);
  });

  // The server stopping by itself, such as when its port is taken, leaves the phone nothing to
  // talk to, so this script stops too. `stopping` tells that apart from this script stopping it.
  let stopping = false;
  server.on('exit', (code) => {
    if (!stopping) {
      console.error(`Huddle's server stopped (exit code ${code}). If it said its port is in use:`);
      console.error(portTakenMessage(HUDDLE_PORT, "Huddle's server cannot listen on it"));
      process.exit(1);
    }
  });

  // However this script ends (Ctrl+C, an error, a normal exit), the server goes with it. On
  // Windows a child keeps running after its parent ends unless it is stopped.
  process.on('exit', () => {
    stopping = true;
    server.kill();
  });
  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));
}

const url = (app, address = chosen) => `http://${address}:${PORT}/${app}.bundle`;

console.log(`\nScan this with Lynx Explorer to open the ${appName} app:\n`);
qrcode.generate(url(appName), { small: true });
console.log(`\n${url(appName)}`);

for (const other of APPS.filter((app) => app !== appName)) {
  console.log(`The ${other} app: ${url(other)} (npm run phone -- --app ${other} for its QR code)`);
}

// The other addresses, in case the phone is on another of the PC's networks.
const others = addresses.filter(({ address }) => address !== chosen);
if (others.length > 0) {
  console.log("\nIf the phone can't connect, the PC's other addresses are:");
  for (const { adapter, address } of others) {
    console.log(`  ${address.padEnd(15)}  ${adapter}    npm run phone -- --ip ${address}`);
  }
}

if (appName === 'huddle') {
  console.log(`\nHuddle's server: http://${chosen}:${HUDDLE_PORT}/ (open it in a browser too, to chat with the phone)`);
}

console.log('\nThe phone must be on the same Wi-Fi as this PC. Press Ctrl+C to stop.\n');
