/**
 * The network check's page: no app, only the main thread's web platform, exercised against a
 * test server (`network-probe.ts`, run by `network-smoke.js`).
 *
 * Like an app's page, each thread's build keeps only its own branch (`page.ts`).
 */
import { onRenderPage, sendMessage } from '@lynx-js/lynx-runtime/mts';
import { runBackground } from './page';
import { serveNetwork } from './network/background';
import { pageNetwork } from './network/main-thread';
import { exerciseNetwork } from './network-probe';
import { installWebPlatform, setServer } from './web-platform';

if (__MAIN_THREAD__) {
  installWebPlatform();
  pageNetwork();
  __CreatePage('0', 0);

  onRenderPage<{ server?: string }>((data) => {
    setServer(data.server);
    void exerciseNetwork().then((report) => {
      sendMessage('network-probe', report);
    });
  });
}

if (__BACKGROUND__) {
  runBackground('network', { network: serveNetwork });
}
