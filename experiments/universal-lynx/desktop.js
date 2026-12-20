import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { app, lynxBridge, LynxWindow } from '@lynx-js/lynxtron';

const probe = process.argv.includes('--probe');

app.on('window-all-closed', () => {
  app.quit();
});

app.whenReady().then(() => {
  const window = new LynxWindow({
    width: 420,
    height: 400,
    show: false,
    windowless: probe,
  });

  let timeout;
  if (probe) {
    timeout = setTimeout(() => {
      console.error('Timed out waiting for the Lynx counter results.');
      app.exit(1);
    }, 10_000);

    lynxBridge.once('counter-probe', (result) => {
      clearTimeout(timeout);
      const expected = {
        initial: [['Count 0', 'Double 0'], ['Count 0', 'Double 0']],
        afterFirst: ['Count 1', 'Double 2'],
        disabled: ['Count 3', 'Double 6'],
        textRetained: true,
        firstRemoved: true,
        freshView: true,
        remounted: ['Count 0', 'Double 0'],
        afterRemountPress: ['Count 1', 'Double 2'],
        second: ['Count 1', 'Double 2'],
        mountedInOrder: true,
      };

      if (!isDeepStrictEqual(result, expected)) {
        console.error('Unexpected Lynx counter results.', result);
        app.exit(1);
        return;
      }

      console.log('Lynx counter results', result);
      app.quit();
    });
  }

  window.once('--lynx-error', (...details) => {
    console.error('Lynx failed to load the counter.', ...details);
    app.exit(1);
  });

  window.once('ready-to-show', () => {
    if (probe) {
      if (!window.updateMetaData({ updateData: { exercise: true } })) {
        console.error('Lynx rejected the counter exercise.');
        app.exit(1);
      }
    } else {
      window.show();
    }
  });

  const bundle = fileURLToPath(new URL('./dist/counter.bundle', import.meta.url));
  if (!window.loadFile(bundle)) {
    console.error('Lynx rejected the counter bundle.');
    app.exit(1);
  }
});
