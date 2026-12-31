/**
 * What the buttons of a title bar do, for an app that draws its own (`desktop.titleBar` in `native.config.ts`):
 *
 *     window.minimize()    window.maximize()    window.restore()    window.close()
 *
 * They are Chrome's names, for a web app that is installed and has no bar of the system's. A browser's tab and a phone have the
 * last one only, which does nothing there (`lynx/window/window.ts`). How the window is now is a media query,
 * `(display-state: maximized)`.
 *
 * https://github.com/ivansandrk/additional-windowing-controls
 */
import { callHost } from '../../lynx/host/host-calls';

export function installWindowControls(): void {
  for (const name of ['minimize', 'maximize', 'restore', 'close']) {
    Object.defineProperty(globalThis, name, { value: () => callHost('window', name).then(() => undefined), writable: true, configurable: true });
  }
}
