/** What each API says of itself, in the `about.ts` of its folder. */
export interface NativeApi {
  /** Its name in calls to the host, and its folder here. */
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
  /** The function that adds it to the page, from its `page.ts`. */
  readonly install: string;
  /** Its class in the Android app, from its `android/`. None for what only a desktop has to be asked for. */
  readonly javaClass?: string;
  /** Its class in the iPhone app, from its `ios/`. One with a `javaClass` and without this is not on the iPhone yet. */
  readonly swiftClass?: string;
  /**
   * What an iPhone's question for it needs in the app's `Info.plist`: the key, and what stands there when the app gives no reason
   * of its own (`reasons` in `native.config.ts`). Without one there, iOS ends the app as it asks.
   */
  readonly iphoneAsks?: { readonly key: string; readonly otherwise: string };
  /** The names of others that it is built on. An app that uses it has those too, whatever its `leaveOut` says. */
  readonly needs?: readonly string[];
  /** The Android apps it talks to. Android hides from an app every other that it does not name. */
  readonly talksTo?: readonly string[];
  /** The Android permissions it needs, without `android.permission.`. One that is not Android's own has its whole name. */
  readonly permissions: readonly string[];
  /**
   * Those among them that go in only once the app's `native.config.ts` allows them. They show others something the person would not
   * expect, and a store wants to know why. A library could bring such a use, and its developer would not notice.
   */
  readonly sensitive?: readonly string[];
  /** Those that only some uses of it need, each with how such a use shows in the app's finished code. */
  readonly permissionsWhen?: readonly { readonly name: string; readonly pattern: RegExp }[];
  /** Whether the person is asked for them. Android gives the others by itself. */
  readonly asks?: true;
}
