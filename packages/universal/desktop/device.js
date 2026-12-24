/**
 * How things are with the PC, for the page: whether it has a network, whether the window is in
 * front, and the languages the person reads (`lynx/web-platform/device.ts`).
 *
 * The person's choice of a dark look is not among them. Lynxtron has no way to tell its engine of
 * it, and so the style sheets' `@media (prefers-color-scheme: dark)` never apply on the desktop; the
 * page's `matchMedia` must give the same answer, so this says light.
 */
import { networkInterfaces } from 'node:os';

/** How often to look whether the network has come or gone. Node has no event for it. */
const NETWORK_CHECK = 3000;

/**
 * Follow `window`, calling `changed` with the new state whenever something in it changes, until the
 * window closes. `now()` gives the state for the page's start.
 */
export function followDevice(window, changed) {
  let state = {
    online: hasNetwork(),
    visible: true,
    dark: false,
    languages: [Intl.DateTimeFormat().resolvedOptions().locale],
  };

  const change = (part) => {
    const next = { ...state, ...part };
    if (next.online !== state.online || next.visible !== state.visible) {
      state = next;
      changed(state);
    }
  };

  // Behind other windows still counts as in front, as it may in a browser: only a window put away
  // is hidden.
  window.on('minimize', () => change({ visible: false }));
  window.on('hide', () => change({ visible: false }));
  window.on('restore', () => change({ visible: true }));
  window.on('show', () => change({ visible: true }));

  const timer = setInterval(() => change({ online: hasNetwork() }), NETWORK_CHECK);
  // The app may quit while this waits.
  timer.unref();
  window.once('closed', () => clearInterval(timer));

  return { now: () => state };
}

/** Whether the PC has an address on any network but its own. */
function hasNetwork() {
  return Object.values(networkInterfaces()).flat().some((address) => address !== undefined && !address.internal);
}
