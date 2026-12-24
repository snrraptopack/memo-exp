/**
 * The web's APIs a native app needs its host for, and which of them an app uses.
 *
 * An app gets only the ones it uses: their code in the bundle, their Java in the Android app and
 * their permissions in its manifest. Nobody lists them. The build looks for each in the finished
 * bundle, where only code that runs is left, the app's own and its libraries' alike
 * (`usedNativeApis`), and then builds again with those in it (`native-build.ts`).
 *
 * To add one: its page side in `apis/<name>/page.ts`, its Java in `apis/<name>/android/`, its desktop side
 * in `desktop/host-calls.js` when the desktop can do it, and its line here.
 */

/** One of the APIs. */
export interface NativeApi {
  /** Its name in calls to the host, and its folder in `android-apis/`. */
  readonly name: string;
  /** What an app calls it, for messages. */
  readonly title: string;
  /** How the build knows, from an app's finished code, that the app uses it. */
  readonly usedAs: {
    /** The members of `navigator` it adds. */
    readonly members?: readonly string[];
    /** The global it adds. */
    readonly global?: string;
    /** For a module of this package: a text its code holds, which goes when the app does not use it. */
    readonly text?: string;
    /** Any other way its use shows. */
    readonly pattern?: RegExp;
  };
  /** The function that adds it to the page, from `lynx/apis/<name>.ts`. */
  readonly install: string;
  /** Its class in the Android app. */
  readonly javaClass: string;
  /** The Android permissions it needs, without `android.permission.`. */
  readonly permissions: readonly string[];
}

export const NATIVE_APIS: readonly NativeApi[] = [
  {
    name: 'clipboard',
    title: 'navigator.clipboard',
    usedAs: { members: ['clipboard'] },
    install: 'installClipboard',
    javaClass: 'ClipboardApi',
    permissions: [],
  },
  {
    name: 'share',
    title: 'navigator.share',
    usedAs: { members: ['share', 'canShare'] },
    install: 'installShare',
    javaClass: 'ShareApi',
    permissions: [],
  },
  {
    name: 'vibrate',
    title: 'navigator.vibrate',
    usedAs: { members: ['vibrate'] },
    install: 'installVibrate',
    javaClass: 'VibrateApi',
    // One Android grants by itself: the person is not asked, and the store does not show it.
    permissions: ['VIBRATE'],
  },
  {
    name: 'location',
    title: 'navigator.geolocation',
    usedAs: { members: ['geolocation'] },
    install: 'installGeolocation',
    javaClass: 'LocationApi',
    permissions: ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION'],
  },
  {
    name: 'notification',
    title: 'Notification',
    usedAs: { global: 'Notification' },
    install: 'installNotification',
    javaClass: 'NotificationApi',
    permissions: ['POST_NOTIFICATIONS'],
  },
  {
    name: 'files',
    title: 'pickFiles and takePhoto',
    usedAs: { text: '[auwla-files]' },
    install: 'installFiles',
    javaClass: 'FilesApi',
    // The phone's own picker and camera app do it, so none.
    permissions: [],
  },
  {
    name: 'unlock',
    title: 'unlock',
    usedAs: { text: '[auwla-unlock]' },
    install: 'installUnlock',
    javaClass: 'UnlockApi',
    // Android grants it by itself: the phone does the asking.
    permissions: ['USE_BIOMETRIC'],
  },
  {
    name: 'locales',
    title: 'Intl and toLocaleString',
    usedAs: { global: 'Intl', pattern: /[."'`]toLocale(?:Date|Time)?String\b/ },
    install: 'installLocales',
    javaClass: 'LocalesApi',
    permissions: [],
  },
  {
    name: 'random',
    title: 'crypto',
    usedAs: { global: 'crypto' },
    install: 'installRandom',
    javaClass: 'RandomApi',
    permissions: [],
  },
];

/**
 * The languages `code` names where it writes a date or a number, such as `toLocaleDateString('en-GB')`,
 * and any text that is a language of a country. A page carries these beside the person's own.
 */
export function namedLocales(code: string): string[] {
  const asked = /(?:DateTimeFormat|NumberFormat|PluralRules|RelativeTimeFormat|toLocale(?:Date|Time)?String)(?:\s*\(|["'`]\s*\)\s*,)\s*\[?\s*["'`]([a-zA-Z-]{2,})["'`]/g;
  const written = /["'`]([a-z]{2,3}-[A-Z]{2})["'`]/g;
  return [...new Set([asked, written].flatMap((pattern) => Array.from(code.matchAll(pattern), ([, tag]) => tag!)))];
}

/** The APIs `code` uses, leaving out the ones the app's `native.config.ts` says it does not want. */
export function usedNativeApis(code: string, leaveOut: readonly string[] = []): NativeApi[] {
  return NATIVE_APIS.filter(({ name, usedAs: { members = [], global, text, pattern } }) => (
    !leaveOut.includes(name) && (
      members.some((member) => usesMember(code, member))
      || (global !== undefined && usesGlobal(code, global))
      || (text !== undefined && code.includes(text))
      || pattern?.test(code) === true
    )
  ));
}

/*
 * Where a component shows what a call gives, Auwla follows the call's reads, and its compiled code hands
 * the receiver and the method's name to the runtime instead of calling it there. So each search below
 * looks for this form too, `m` being any name:
 *
 *     day.toLocaleDateString('en-GB')   →   m(m(day, "toLocaleDateString"), ["en-GB"])
 *     crypto.randomUUID()               →   m(m(crypto, "randomUUID"), [])
 *     fetch(url)                        →   m(fetch, [url])
 *     new Blob(parts)                   →   m(Blob, [parts])
 */

/** The web's names that come with the network (`lynx/web-platform/network.ts`), used with `new`. */
const NETWORK_CLASSES = ['Blob', 'File', 'FormData', 'Headers', 'ReadableStream', 'Request', 'Response', 'WebSocket'];

/** Whether `code`, an app's bundle without the network, calls `fetch` or makes one of the network's own things. */
export function usesNetwork(code: string): boolean {
  return /(?<![\w$.])fetch\s*\(|[(,]\s*fetch\s*[,)]|\b(?:globalThis|window|self)\s*\.\s*fetch\b/.test(code)
    || new RegExp(`(?:\\bnew\\s+(?:(?:globalThis|window|self)\\s*\\.\\s*)?(?:${NETWORK_CLASSES.join('|')})\\b|\\(\\s*(?:${NETWORK_CLASSES.join('|')})\\s*,\\s*\\[)`).test(code);
}

/**
 * Whether `code` uses the global called `name`, and has no variable of its own by that name:
 * `new Notification(…)`, `Notification.permission`, `typeof Notification`.
 */
function usesGlobal(code: string, name: string): boolean {
  const used = new RegExp(`\\bnew\\s+(?:(?:globalThis|window|self)\\s*\\.\\s*)?${name}\\b|(?<![\\w$.])${name}\\s*\\.|\\b(?:globalThis|window|self)\\s*\\.\\s*${name}\\b|\\btypeof\\s+${name}\\b|\\(\\s*${name}\\s*,\\s*["'\`[]`);
  const own = new RegExp(`\\b(?:class|function|const|let|var)\\s+${name}\\b`);
  return used.test(code) && !own.test(code);
}

/**
 * Whether `code` uses `navigator.<member>`, in any of the ways it is written:
 *
 *     navigator.share(…)     navigator?.share     navigator['share']
 *     'share' in navigator
 *     const { share } = navigator
 *
 * The bundle's own rewriting of `?.` adds two more, with a name `t` of its making:
 *
 *     navigator.share?.(…)     →   (t = navigator).share
 *     navigator?.share         →   null == (t = navigator) ? void 0 : t.share
 */
function usesMember(code: string, member: string): boolean {
  return new RegExp([
    `\\bnavigator\\s*(?:\\?\\.|\\.)\\s*${member}\\b`,
    `\\bnavigator\\s*,\\s*["'\`]${member}["'\`]`,
    `\\bnavigator\\s*(?:\\?\\.)?\\s*\\[\\s*["'\`]${member}["'\`]\\s*\\]`,
    `["'\`]${member}["'\`]\\s*in\\s+(?:[\\w$]+\\.)?navigator\\b`,
    `\\{[^{}]*\\b${member}\\b[^{}]*\\}\\s*=\\s*(?:[\\w$]+\\.)?navigator\\b`,
    `=\\s*(?:[\\w$]+\\.)?navigator\\s*\\)\\s*\\.\\s*${member}\\b`,
    `([\\w$]+)\\s*=\\s*(?:[\\w$]+\\.)?navigator\\s*\\)[^;{}]{0,80}\\b\\1\\.${member}\\b`,
  ].join('|')).test(code);
}
