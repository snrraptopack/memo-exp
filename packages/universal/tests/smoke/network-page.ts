/**
 * The network check's page: no app, only the main thread's web platform, exercised against a
 * test server (`network-probe.ts`, `network-server.js`), to which it hands in what it saw.
 *
 * Like an app's page, each thread's build keeps only its own branch (`page.ts`).
 */
import { onRenderPage } from '@lynx-js/lynx-runtime/mts';
import { runBackground } from '../../lynx/page';
import { serveNetwork } from '../../lynx/network/background';
import { pageNetwork } from '../../lynx/network/main-thread';
import { exerciseNetwork } from './network-probe';
import { setServer } from '../../lynx/web-platform';

if (__MAIN_THREAD__) {
  pageNetwork();
  const page = __CreatePage('0', 0);

  onRenderPage<{ server?: string }>((data) => {
    // The iPhone's host names none, and the check's own is on this port then (`network-phone.js`).
    setServer(data.server ?? 'http://127.0.0.1:47331');
    const showPicture = (address: string) => {
      const picture = __CreateImage(__GetElementUniqueID(page));
      __SetInlineStyles(picture, 'width: 10px; height: 10px;');
      __SetAttribute(picture, 'src', address);
      __AppendElement(page, picture);
      __FlushElementTree();
    };
    // On the desktop a picture comes through the app's own proxy (`desktop/media-proxy.js`), which this check has not.
    void exerciseNetwork(data.server === undefined ? showPicture : undefined).then((report) => fetch('/report', { method: 'POST', body: JSON.stringify(report) }));
  });
}

if (__BACKGROUND__) {
  runBackground('network', { network: serveNetwork });
}
