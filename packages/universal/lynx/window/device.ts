/**
 * How things are with the device and the window, as the host last said. `navigator`, `matchMedia`, `document` and
 * `window.innerWidth` read it from here. What sends the events when it changes is `host-news.ts`.
 */
import { mayHaveMoved } from '../tree/moves';

/** How things are with the device. Hosts send all of it each time. */
export interface DeviceState {
  /** Whether the device has a network. */
  readonly online: boolean;
  /** Whether the app is in front, and not behind another or minimized. */
  readonly visible: boolean;
  /** Whether the person prefers a dark look. */
  readonly dark: boolean;
  /** Whether the person turned animations off for the whole device. */
  readonly reducedMotion: boolean;
  /** The languages the person reads, the preferred one first: `['en-GH', 'ak']`. */
  readonly languages: readonly string[];
  /**
   * What the window has in place of the system's title bar: nothing (`borderless`), or the system's buttons over the page, as a Mac
   * does (`window-controls-overlay`). `standalone` with the usual bar, and on a phone. The names are the web's, for `(display-mode: …)`.
   */
  readonly displayMode?: 'standalone' | 'borderless' | 'window-controls-overlay';
  /** How large the window is made, for `(display-state: …)`. */
  readonly displayState?: 'normal' | 'maximized' | 'minimized' | 'fullscreen';
}

/** Until the host says otherwise, and on a host that says nothing, such as Lynx Explorer. */
let device: DeviceState = { online: true, visible: true, dark: false, reducedMotion: false, languages: ['en-US'] };

export function deviceNow(): DeviceState {
  return device;
}

/** Take `state` over what is known already, for a host that says only some of it. */
export function setDevice(state: Partial<DeviceState>): void {
  device = {
    online: state.online ?? device.online,
    visible: state.visible ?? device.visible,
    dark: state.dark ?? device.dark,
    reducedMotion: state.reducedMotion ?? device.reducedMotion,
    languages: state.languages === undefined || state.languages.length === 0 ? device.languages : state.languages,
    displayMode: state.displayMode ?? device.displayMode ?? 'standalone',
    displayState: state.displayState ?? device.displayState ?? 'normal',
  };
}

/** The languages the person reads, the preferred one first. */
export function currentLanguages(): readonly string[] {
  return device.languages;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** What Lynx says of the screen, in its own pixels, before the page has a size. */
interface ScreenInfo {
  readonly pixelWidth?: number;
  readonly pixelHeight?: number;
  readonly pixelRatio?: number;
}

const screenInfo = (): ScreenInfo => (globalThis as { readonly SystemInfo?: ScreenInfo }).SystemInfo ?? {};

/** How many of the screen's pixels make one of the web's. */
export function pixelRatio(): number {
  const { pixelRatio: ratio = 1 } = screenInfo();
  return ratio > 0 ? ratio : 1;
}

function sizeOfScreen(): Size {
  const { pixelWidth = 0, pixelHeight = 0 } = screenInfo();
  return pixelWidth > 0 && pixelHeight > 0
    ? { width: pixelWidth / pixelRatio(), height: pixelHeight / pixelRatio() }
    : { width: 0, height: 0 };
}

let size = sizeOfScreen();

/** The window's size, in the web's pixels: the screen's until the page has been laid out, and zeros if that is not known either. */
export function windowSize(): Size {
  return size;
}

export function setWindowSize(next: Size): void {
  size = next;
  mayHaveMoved();
}
