/** Lynx's answer for one style of an element, which its types leave out. Asked in one place alone (`window/computed-style.ts`). */
declare function __GetComputedStyleByKey(element: import('@lynx-js/type-element-api').ElementRef, name: string): unknown;

/** Thread flags are defined by the Lynx Rsbuild plugin. */
declare const __MAIN_THREAD__: boolean;
declare const __BACKGROUND__: boolean;

/**
 * The background thread's native modules: the host's bridge for the page's messages
 * (`bridge.ts`), Lynxtron's on the desktop and the Android app's own, and others a host may have.
 */
declare const NativeModules: {
  readonly [name: string]: unknown;
  readonly bridge?: { send(channel: string, value: unknown): void };
  /** The Android app's bridge (`android/`, `HostBridgeModule.java`). */
  readonly AuwlaHost?: { send(channel: string, value: unknown): void };
  /** Lynx's WebSocket on a phone (`network/background-sockets.ts`). */
  readonly LynxWebSocketModule?: unknown;
};

/**
 * The app's server the bundle was built with (`AUWLA_SERVER`), or an empty string. The rsbuild
 * native build defines it (`src/build/native-build.ts`); the host's own setting wins over it (`page.ts`).
 */
declare const __AUWLA_SERVER__: string;

/**
 * Whether the bundle logs the requests Lynx's own network makes (`AUWLA_NETWORK_LOG=1`,
 * `src/build/native-build.ts`, `network/background.ts`).
 */
declare const __AUWLA_NETWORK_LOG__: boolean;

/**
 * Whether the app writes HTML tags (`src/build/native-build.ts`). What only they need is behind this, and an app without
 * any has none of it in its bundle. Ask for it by this name, where the code is: the bundler reads it before it knows what
 * a constant made of it is, and only then leaves out the modules that are asked for behind it.
 */
declare const __AUWLA_HTML__: boolean;

/**
 * Lynx's `lynx` object, which each thread's code is given. The background thread's has Lynx's
 * own `fetch` (`network/background.ts`) and its JavaScript modules (`getJSModule`,
 * `network/background-sockets.ts`); its other members are not used here.
 */
declare const lynx: {
  readonly fetch?: unknown;
  /** Lynx's modules for the background thread, such as `GlobalEventEmitter`. */
  readonly getJSModule?: (name: string) => unknown;
};
