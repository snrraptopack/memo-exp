/**
 * How things are with the PC, for the page: whether it has a network, whether the window is in
 * front, whether the person turned animations off, and the languages they read (`lynx/window/device.ts`).
 *
 * The person's choice of a dark look is not among them. Lynxtron has no way to tell its engine of
 * it, and so the style sheets' `@media (prefers-color-scheme: dark)` never apply on the desktop; the
 * page's `matchMedia` must give the same answer, so this says light.
 */
import { execFile } from 'node:child_process';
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
    reducedMotion: false,
    languages: [Intl.DateTimeFormat().resolvedOptions().locale],
  };

  const change = (part) => {
    const next = { ...state, ...part };
    if (Object.keys(part).some((key) => next[key] !== state[key])) {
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

  // It is turned in the PC's settings, so whoever did that comes back to this window.
  const askMotion = () => wantsNoMotion((reducedMotion) => change({ reducedMotion }));
  askMotion();
  window.on('focus', askMotion);

  const timer = setInterval(() => change({ online: hasNetwork() }), NETWORK_CHECK);
  // The app may quit while this waits.
  timer.unref();
  window.once('closed', () => clearInterval(timer));

  return { now: () => state };
}

/** Where each system keeps whether animations are off, and how its answer says so. Lynxtron does not tell. */
const MOTION_SETTINGS = {
  win32: {
    ask: ['reg', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'UserPreferencesMask']],
    // Bytes of switches, as `9E1E078012000000`. The second one of the fifth byte is "Animation effects".
    isOff: (answer) => {
      const mask = /REG_BINARY\s+([\dA-F]{10,})/i.exec(answer)?.[1];
      return mask !== undefined && (Number.parseInt(mask.slice(8, 10), 16) & 2) === 0;
    },
  },
  darwin: {
    ask: ['defaults', ['read', 'com.apple.universalaccess', 'reduceMotion']],
    isOff: (answer) => answer.trim() === '1',
  },
};

/** Tell `answer` whether the person turned animations off for the whole PC. Where that can't be known, it says nothing. */
function wantsNoMotion(answer) {
  const setting = MOTION_SETTINGS[process.platform];
  if (setting === undefined) {
    return;
  }
  const [program, words] = setting.ask;
  execFile(program, words, { windowsHide: true, timeout: 5000 }, (error, said) => {
    // A Mac says it as an error if the person has never touched the setting.
    answer(error === null && setting.isOff(said));
  });
}

/** Whether the PC has an address on any network but its own. */
function hasNetwork() {
  return Object.values(networkInterfaces()).flat().some((address) => address !== undefined && !address.internal);
}
