import { onDestroy, onRenderPage, onUpdateData, sendMessage } from '@lynx-js/lynx-runtime/mts';
import { bindPage } from '@lynx-js/lynx-runtime/bts';
import { exerciseCounters } from './counter-probe';
import { mountApp } from './mount-app';
import './page.css';

function startPage(): void {
  const page = __CreatePage('0', 0);
  __SetClasses(page, 'page');

  onRenderPage(() => {
    const app = mountApp(page);

    const stopProbe = onUpdateData<{ exercise?: boolean }>((data) => {
      if (data.exercise !== true) {
        return;
      }

      sendMessage('counter-probe', exerciseCounters(app.root));
    });

    onDestroy(() => {
      stopProbe();
      app.dispose();
    });
  });
}

if (__MAIN_THREAD__) {
  if (typeof globalThis.queueMicrotask !== 'function') {
    // PrimJS supplies Promise jobs without the browser's queueMicrotask API.
    // Auwla uses this hook to recover abandoned component build scopes.
    globalThis.queueMicrotask = (run) => {
      void Promise.resolve().then(run);
    };
  }

  startPage();
} else if (__BACKGROUND__) {
  const page = bindPage();
  page.onMessage('counter-probe', (result) => {
    NativeModules.bridge?.send('counter-probe', result);
  });
}
