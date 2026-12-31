/**
 * How things are with the PC, for the page: whether it has a network, whether the window is in
 * front, whether the person turned animations off or chose a dark look, and the languages they read
 * (`lynx/window/device.ts`).
 *
 * Lynxtron has no way to tell its engine of the dark look. So a build for the desktop has the style
 * sheets' `@media (prefers-color-scheme: dark)` ask the page, which knows it from here
 * (`withSchemeOfPage`, `src/css/css-queries.ts`).
 */
import { execFile } from 'node:child_process';
import { networkInterfaces } from 'node:os';

/** How often to look whether the network has come or gone. Node has no event for it. */
const NETWORK_CHECK = 3000;

/** How often to look whether the PC has turned dark by itself, as it may in the evening. */
const DARK_CHECK = 60_000;

/**
 * Follow `window`, calling `changed` with the new state whenever something in it changes, until the
 * window closes. `now()` gives the state, and `ready` is there once it says whether the PC is dark: the
 * page needs that for what it draws first.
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

  // They are turned in the PC's settings, so whoever did that comes back to this window.
  const askMotion = async () => change({ reducedMotion: await isSet(MOTION_SETTINGS, state.reducedMotion) });
  const askDark = async () => change({ dark: await isSet(DARK_SETTINGS, state.dark) });
  void askMotion();
  const ready = askDark();
  window.on('focus', askMotion);
  window.on('focus', askDark);

  const timers = [
    setInterval(() => change({ online: hasNetwork() }), NETWORK_CHECK),
    setInterval(() => state.visible && void askDark(), DARK_CHECK),
  ];
  // The app may quit while these wait.
  timers.forEach((timer) => timer.unref());
  window.once('closed', () => timers.forEach((timer) => clearInterval(timer)));

  return { now: () => state, ready };
}

/** Where each system keeps whether animations are off, and how its answer says so (`isSet`). Lynxtron does not tell. */
const MOTION_SETTINGS = {
  win32: {
    ask: ['reg', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'UserPreferencesMask']],
    // Bytes of switches, as `9E1E078012000000`. The second one of the fifth byte is "Animation effects".
    isSet: (answer) => {
      const mask = /REG_BINARY\s+([\dA-F]{10,})/i.exec(answer)?.[1];
      return mask !== undefined && (Number.parseInt(mask.slice(8, 10), 16) & 2) === 0;
    },
  },
  darwin: {
    ask: ['defaults', ['read', 'com.apple.universalaccess', 'reduceMotion']],
    isSet: (answer) => answer.trim() === '1',
  },
};

/** The same for the look the person chose for their apps. */
export const DARK_SETTINGS = {
  win32: {
    ask: ['reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', '/v', 'AppsUseLightTheme']],
    isSet: (answer) => /REG_DWORD\s+0x0\b/i.test(answer),
  },
  darwin: {
    // Nothing is there while it is light.
    ask: ['defaults', ['read', '-g', 'AppleInterfaceStyle']],
    isSet: (answer) => answer.trim() === 'Dark',
  },
  linux: {
    ask: ['gsettings', ['get', 'org.gnome.desktop.interface', 'color-scheme']],
    isSet: (answer) => answer.includes('prefer-dark'),
  },
};

/** Whether the person has one of these settings on. It is off where that can't be known, and as it `was` if the PC takes too long. */
function isSet(settings, was) {
  const setting = settings[process.platform];
  if (setting === undefined) {
    return Promise.resolve(false);
  }
  const [program, words] = setting.ask;
  return new Promise((resolve) => {
    // The app's first page waits for one of these, so not for long.
    execFile(program, words, { windowsHide: true, timeout: 1000 }, (error, said) => {
      // A Mac says it as an error if the person has never touched the setting.
      resolve(error?.killed === true ? was : error === null && setting.isSet(said));
    });
  });
}

/** Whether the PC has an address on any network but its own. */
function hasNetwork() {
  return Object.values(networkInterfaces()).flat().some((address) => address !== undefined && !address.internal);
}
