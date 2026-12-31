/**
 * `native.config.ts`: what a native app needs to be told that a web app does not, such as its name
 * on a phone, its id in a store, and where its server is.
 *
 *     import { defineNative } from '@auwla/universal/config';
 *
 *     export default defineNative({
 *       name: 'My App',
 *       id: 'com.yourcompany.myapp',
 *       version: '1.0.0',
 *       icon: './icon.png',
 *       server: 'https://api.yourapp.com',
 *     });
 *
 * It sits beside `vite.config.ts`, which keeps only `universal: true`. Every setting is optional
 * while developing, and so is the file; a release for a store needs an `id`, and a `server` when
 * the app has one (`auwla android --release`).
 *
 * Much of it ends up inside the app, where anyone can read it. It is no place for a password, an
 * API key or a signing key.
 */

/** Which server the app talks to, by how it is built. */
export interface NativeServers {
  /** For `auwla desktop`, `phone`, `android` and `ios`. Left out, they start the app's server on this PC and use that. */
  readonly development?: string;
  /** For `auwla android --release`. */
  readonly release?: string;
}

/** An app's `native.config.ts`. */
export interface NativeConfig {
  /** The name people see: under the app's icon, and on its window until a `<head>` sets a title. */
  readonly name?: string;
  /**
   * The app's id in a store and on a phone, as a domain of yours written backwards:
   * `com.yourcompany.myapp`. It names the app for good: a store takes another id as another app.
   */
  readonly id?: string;
  /** The app's version, as three numbers: `1.4.0`. Default `1.0.0`. */
  readonly version?: string;
  /**
   * The app's icon: a square PNG, 512 pixels or more, as a path from this file. A phone cuts it to
   * its own shape, often a circle, so keep what matters away from the corners.
   */
  readonly icon?: string;
  /**
   * The server the app talks to. One address is where it is deployed: a release uses it, and while developing the app
   * uses the server started on this PC. To develop on a deployed server too, name one for each:
   *
   *     server: { development: 'https://yourapp.com', release: 'https://yourapp.com' }
   *
   * `--server <url>` on the command line goes before both.
   */
  readonly server?: string | NativeServers;
  /**
   * The app's pages that a link of the web opens in the app, not in the browser, as your routes are written:
   *
   *     links: ['/alert/:id', '/invite/*']
   *
   * They are links to `server`. Write the whole address of one that is somewhere else: `https://yourapp.com/alert/:id`. The
   * website has to say that the app may open them, and `auwla android --release` prints what to put there.
   */
  readonly links?: readonly string[];
  /**
   * The color behind the page: what shows while the app opens, and behind the phone's status and
   * navigation bars unless the app is `edgeToEdge`. The bars' icons turn dark or light to show on
   * it. As `#rrggbb`; default `#ffffff`.
   *
   * An app whose styles have a dark look (`@media (prefers-color-scheme: dark)`) gives one for each:
   * `{ light: '#ffffff', dark: '#18181b' }`.
   */
  readonly background?: string | { readonly light: string; readonly dark: string };
  /**
   * Whether the page fills the whole screen, under the phone's bars too, as `viewport-fit=cover`
   * makes a web page do. The page then keeps clear of them with `env(safe-area-inset-top)` and the
   * other three edges. An app whose styles never name that one is kept between the bars all the same, and the
   * build says so. Default false: the page gets the space between the bars.
   */
  readonly edgeToEdge?: boolean;
  /**
   * Whether the app keeps the last data it showed, on the phone too. A page opened again then shows it at once, and
   * asks the server for the new data behind it, and the app opens without a network. Signing in or out drops it.
   * Default true. Set it to false for an app whose data must not stay on the phone, or must never be a moment old.
   *
   * An update of the app keeps the data. When its pages need data of another shape than before, give the data a version,
   * and a higher one at each such change: `{ version: 2 }`. The app then starts with none.
   */
  readonly keepData?: boolean | { readonly version: number };
  /**
   * Native APIs to leave out of the app, although its code, or a library's, mentions them:
   * `clipboard`, `share`, `vibrate`. `auwla android` says which an app has.
   */
  readonly leaveOut?: readonly string[];
  /**
   * The packages that may bring native code into the app: `['auwla-contacts']`. Such code can do all that the app can, so a
   * build stops at one that is not here, and prints the line to add. The app's own plugins need none.
   */
  readonly plugins?: readonly string[];
  /**
   * Why the app wants what the person has to allow, in a sentence they read:
   *
   *     reasons: { location: 'To show the bikes near you.' }
   *
   * Android shows it to someone who said no and is asked again. An iPhone shows it with every question but the one for
   * notifications, and has two of its own:
   * `files` for the camera (`takePhoto`), and `unlock` for Face ID. A plugin's is by the plugin's name:
   * `{ contacts: 'To find your friends.' }`.
   */
  readonly reasons?: {
    readonly location?: string;
    readonly notification?: string;
    readonly files?: string;
    readonly unlock?: string;
    readonly [plugin: string]: string | undefined;
  };
  /** The app's window on a computer: in `auwla desktop`, and in the app that `auwla desktop --release` makes. */
  readonly desktop?: {
    /** The size of the page as the window opens, in CSS pixels. Default 480 by 720. */
    readonly width?: number;
    readonly height?: number;
    /** The smallest the person can make it. */
    readonly minWidth?: number;
    readonly minHeight?: number;
    /**
     * `system`, the default, is the usual bar, with the app's icon, its title and the buttons. With `none` the page starts at the
     * window's upper edge, and draws a bar of its own:
     *
     *     .bar { display: none; }
     *     @media (display-mode: borderless) {
     *       .bar { display: flex; app-region: drag; }
     *       .bar button { app-region: no-drag; }
     *     }
     *
     * `app-region: drag` is what the person moves the window by. The buttons call `window.minimize()`, `window.maximize()`,
     * `window.restore()` and `window.close()`. A Mac keeps its three buttons, over the page's upper left corner: that is
     * `(display-mode: window-controls-overlay)`, and `env(titlebar-area-x)` says where they end.
     */
    readonly titleBar?: 'system' | 'none';
  };
  /** What only Android asks for. */
  readonly android?: {
    /**
     * The number a store orders versions by: each upload's must be higher than the last. Default,
     * made from `version`: 1.4.0 is 1004000.
     */
    readonly versionCode?: number;
    /**
     * The permissions of Android's that the app may have for its plugins, by Android's names: `['READ_CONTACTS']`. The build stops
     * at one that people are asked for and that is not here, whether a plugin or a library of one brings it. What Auwla's
     * own APIs need goes in by itself, except for `FOREGROUND_SERVICE_LOCATION`: the place while the app is hidden.
     */
    readonly permissions?: readonly string[];
  };
  /** What only an iPhone asks for. */
  readonly ios?: {
    /**
     * The Team ID of your Apple developer account, `A1B2C3D4E5`, which is under Membership details at
     * developer.apple.com/account. Xcode signs the app with it for a real iPhone. The simulator needs none.
     */
    readonly team?: string;
  };
}

declare global {
  /**
   * The app's own window, for a title bar that the page draws (`desktop.titleBar`). They are there in an app on a computer, and in
   * neither a browser's tab nor a phone.
   */
  interface Window {
    minimize(): Promise<void>;
    maximize(): Promise<void>;
    /** Back to the size before `maximize`. */
    restore(): Promise<void>;
  }
}

/** The app's native configuration, as written, with its settings checked as you type. */
export function defineNative(config: NativeConfig): NativeConfig {
  return config;
}
