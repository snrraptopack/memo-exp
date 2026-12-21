/**
 * Serve the built apps to a phone on the same Wi-Fi, and print a QR code that Lynx Explorer
 * scans to open one.
 *
 *     npm run phone                          build, serve, and show the todo app's QR code
 *     npm run phone -- --app counter         the counter's QR code instead
 *     npm run phone -- --app places          the travel list's
 *     npm run phone -- --ip 192.168.1.23     use this address of the PC, when the one picked
 *                                            isn't the Wi-Fi one
 *
 * The phone reaches the PC by the PC's address on the local network, so the server listens on
 * every network adapter (`0.0.0.0`), and the QR code holds that address. The bundles are the
 * same ones the desktop host loads (`dist/<app>.bundle`).
 *
 * https://lynxjs.org/guide/start/quick-start.html
 */
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRsbuild, loadConfig } from '@rsbuild/core';
import qrcode from 'qrcode-terminal';

/** The port the phone connects to. A fixed one, so a QR code scanned before still works. */
const PORT = 3000;

const APPS = ['todo', 'counter', 'places'];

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
await rsbuild.preview();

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

console.log('\nThe phone must be on the same Wi-Fi as this PC. Press Ctrl+C to stop.\n');
