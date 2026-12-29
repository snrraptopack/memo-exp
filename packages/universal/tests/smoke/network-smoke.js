/**
 * The network check on the desktop: a windowless Lynxtron window runs the network check's page
 * (`network-page.ts`), whose main thread makes requests to a test server (`network-server.js`), the
 * way a browser page would (`network-probe.ts`). The page reports what it saw, and this script fails
 * where that differs from what a browser gives.
 *
 *     lynxtron tests/smoke/network-smoke.js --bundle <file>    (run by `run.ts`: `bun run smoke`)
 *
 * The requests travel as in any app: main thread → background thread → this host's Node `fetch`
 * (`desktop/host-network.js`) → the test server, and back in parts.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, LynxWindow } from '@lynx-js/lynxtron';
import { openCookies } from '../../desktop/cookies.js';
import { serveNetwork } from '../../desktop/host-network.js';
import { networkOutcome, startNetworkServer } from './network-server.js';

app.whenReady().then(async () => {
  const server = await startNetworkServer();

  const window = new LynxWindow({ width: 320, height: 240, show: false, windowless: true });
  window.once('--lynx-error', (...details) => {
    fail('Lynx failed to load the network check.', ...details);
  });
  const folder = mkdtempSync(join(tmpdir(), 'auwla-network-'));
  serveNetwork(window, openCookies(join(folder, 'cookies.json')));

  // The network check's bundle (`run.ts`).
  const bundle = process.argv[process.argv.indexOf('--bundle') + 1];
  if (!window.loadFile(bundle, { data: { network: 'host', sockets: 'host', server: server.origin } })) {
    fail('Lynx rejected the network check\'s bundle.');
  }

  const { passed, words } = await networkOutcome(server.origin, 30);
  if (!passed) {
    fail(words);
    return;
  }
  console.log(words);
  server.close();
  rmSync(folder, { recursive: true, force: true });
  app.quit();
});

function fail(...message) {
  console.error(message.join('\n'));
  app.exit(1);
}
