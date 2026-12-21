/**
 * The web's APIs a native app needs its host for, and which of them an app uses.
 *
 * An app gets only the ones it uses: their code in the bundle, their Java in the Android app and
 * their permissions in its manifest. Nobody lists them. The build looks for each in the finished
 * bundle, where only code that runs is left, the app's own and its libraries' alike
 * (`usedNativeApis`), and then builds again with those in it (`native-build.ts`).
 *
 * To add one: its page side in `lynx/apis/`, its Java in `android-apis/<name>/`, its desktop side
 * in `hosts/host-calls.js` when the desktop can do it, and its line here.
 */

/** One of the APIs. */
export interface NativeApi {
  /** Its name in calls to the host, and its folder in `android-apis/`. */
  readonly name: string;
  /** What an app calls it, for messages. */
  readonly title: string;
  /** The members of `navigator` it adds, whose use says that an app needs it. */
  readonly members: readonly string[];
  /** The function that adds them, from `lynx/apis/<name>.ts`. */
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
    members: ['clipboard'],
    install: 'installClipboard',
    javaClass: 'ClipboardApi',
    permissions: [],
  },
  {
    name: 'share',
    title: 'navigator.share',
    members: ['share', 'canShare'],
    install: 'installShare',
    javaClass: 'ShareApi',
    permissions: [],
  },
  {
    name: 'vibrate',
    title: 'navigator.vibrate',
    members: ['vibrate'],
    install: 'installVibrate',
    javaClass: 'VibrateApi',
    // One Android grants by itself: the person is not asked, and the store does not show it.
    permissions: ['VIBRATE'],
  },
];

/** The APIs `code` uses, leaving out the ones the app's `native.config.ts` says it does not want. */
export function usedNativeApis(code: string, leaveOut: readonly string[] = []): NativeApi[] {
  return NATIVE_APIS.filter(({ name, members }) => (
    !leaveOut.includes(name) && members.some((member) => usesMember(code, member))
  ));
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
    `\\bnavigator\\s*(?:\\?\\.)?\\s*\\[\\s*["'\`]${member}["'\`]\\s*\\]`,
    `["'\`]${member}["'\`]\\s*in\\s+(?:[\\w$]+\\.)?navigator\\b`,
    `\\{[^{}]*\\b${member}\\b[^{}]*\\}\\s*=\\s*(?:[\\w$]+\\.)?navigator\\b`,
    `=\\s*(?:[\\w$]+\\.)?navigator\\s*\\)\\s*\\.\\s*${member}\\b`,
    `([\\w$]+)\\s*=\\s*(?:[\\w$]+\\.)?navigator\\s*\\)[^;{}]{0,80}\\b\\1\\.${member}\\b`,
  ].join('|')).test(code);
}
