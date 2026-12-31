/**
 * The iPhone app beside the Android app: what does the same on both, and what the iPhone does not have yet. This is the list
 * to work through when the iPhone is to catch up.
 *
 * `tests/iphone.test.ts` holds it against the two apps' files, so something new on Android has to be written here, too:
 *
 * - `{ in: 'Device.swift' }`: the file under `App/` that does it.
 * - `{ notYet: '…' }`: missing, and what a person notices of that.
 * - `{ notNeeded: '…' }`: the iPhone, or Lynx on it, does it already, or it is only about Android.
 *
 * "Not seen yet" says that nobody has looked whether the iPhone needs it.
 */
export type Compared = { readonly in: string } | { readonly notYet: string } | { readonly notNeeded: string };

/** The classes of the Android app (`android/app/src/main/java/`), by name. */
export const CLASSES: Readonly<Record<string, Compared>> = {
  AppFonts: { notYet: 'fonts are inside the bundle, and a font of its own by weight is not seen yet' },
  AppScreen: { notYet: 'comes with the phone features' },
  AuwlaApplication: { in: 'AppDelegate.swift' },
  BarIcons: { in: 'PageScreen.swift' },
  BoxBehaviors: { in: 'Elements/Elements.m' },
  BoxView: { notYet: 'how a box fades with what sticks out of it is not seen yet' },
  BundleProvider: { in: 'AppSettings.swift' },
  CanceledDrags: { notYet: 'a swipe from the edge while a list scrolls is not seen yet' },
  Cookies: { in: 'Network/Cookies.swift' },
  Device: { in: 'Device.swift' },
  FieldFocus: { notYet: 'a field that is moved on the page may lose the focus and close the keyboard, not seen yet' },
  FieldKeyboard: { in: 'Elements/Fields.m' },
  FieldLetters: { notYet: '`text-transform` does nothing to what is typed' },
  HostBridgeModule: { in: 'HostBridge.swift' },
  HostCalls: { notYet: 'comes with the phone features' },
  LinkScreen: { notYet: 'links of the web (`links` in `native.config.ts`) open the browser. It needs `applinks:` in the app\'s entitlements, `apple-app-site-association` on the website, and `openAt` in `START`' },
  MainActivity: { in: 'PageScreen.swift' },
  Mask: { in: 'Elements/Mask.h' },
  MediaCookies: { notYet: 'a picture that needs a sign-in does not load' },
  NativeApi: { notYet: 'comes with the phone features' },
  NativeApis: { notYet: 'comes with the phone features' },
  NativeElements: { notYet: 'an app has every element the iPhone has, used or not' },
  PageHost: { in: 'PageScreen.swift' },
  PageNetwork: { in: 'Network/PageNetwork.swift' },
  PageView: { notYet: '`touch-action` is not seen yet' },
  Part: { notNeeded: 'a help for the Java of the elements' },
  PartsBody: { notYet: 'a picked file cannot be sent' },
  PickedFiles: { notYet: 'files cannot be picked' },
  PictureBehavior: { notYet: 'a picture without a size in the CSS may move the page as it loads, not seen yet' },
  PictureSizes: { notYet: 'goes with `PictureBehavior`' },
  PictureStore: { notYet: 'a `<canvas>` cannot draw pictures' },
  SavedValues: { in: 'SavedValues.swift' },
  SystemBars: { in: 'Keyboard.swift' },
  TextAreaBehavior: { in: 'Elements/Fields.m' },
  TextAreaUI: { in: 'Elements/Fields.m' },
  TextBehaviors: { in: 'Elements/Words.m' },
  TextFieldBehavior: { in: 'Elements/Fields.m' },
  TextFieldUI: { in: 'Elements/Fields.m' },
  WebSocketModule: { in: 'Network/PageSockets.swift' },
};

/** The phone features with a class for Android (`apis/<name>/android/`), by name. */
export const FEATURES: Readonly<Record<string, Compared>> = {
  battery: { notYet: 'comes with the phone features: `UIDevice.batteryLevel`' },
  clipboard: { notYet: 'comes with the phone features' },
  contacts: { notYet: 'comes with the phone features: `CNContactPickerViewController`, which needs no permission either' },
  download: { notYet: 'comes with the phone features' },
  files: { notYet: 'comes with the phone features' },
  locales: { notYet: 'comes with the phone features' },
  location: { notYet: 'comes with the phone features' },
  'location-hidden': { notYet: 'comes with `location`: `allowsBackgroundLocationUpdates`, and `location` under `UIBackgroundModes` in the app\'s `Info.plist`. The iPhone shows its own sign for it, not the app\'s text' },
  notification: { notYet: 'comes with the phone features' },
  permissions: { notYet: 'comes with the phone features' },
  pictures: { notYet: 'comes with the phone features' },
  plugins: { notYet: 'an app\'s own native code: `isHere` is false for each. It needs `HostCalls` first, then `ios/Torch.swift` beside `android/Torch.java`, and a line for what Apple wants in the app\'s `Info.plist`' },
  push: { notYet: 'comes with the notifications: Apple brings an app\'s messages only from a server with a key of the app\'s Apple account (APNs), so `sendPush` has to learn that way too' },
  random: { notYet: 'comes with the phone features' },
  share: { notYet: 'comes with the phone features' },
  unlock: { notYet: 'comes with the phone features' },
  vibrate: { notYet: 'comes with the phone features' },
  wakelock: { notYet: 'comes with the phone features: `UIApplication.isIdleTimerDisabled`' },
};

/** The elements with a class for Android (`elements/<name>/android/`), by name. */
export const ELEMENTS: Readonly<Record<string, Compared>> = {
  blur: { notYet: 'Lynx has it, and it is not seen yet' },
  canvas: { notYet: 'a `<canvas>` shows nothing' },
  refresh: { notYet: 'Lynx has it, and it is not seen yet' },
  svg: { notNeeded: 'Lynx has it' },
  tiles: { notYet: 'whether Lynx repeats a background of a size is not seen yet' },
  video: { notYet: 'Lynx has it, and it is not seen yet' },
  webgl: { notYet: '`getContext(\'webgl2\')` gives `null`. It needs `canvas` first, then a player of the commands in `elements/webgl/commands.ts` that calls OpenGL ES 3 or ANGLE, in an element `auwla-webgl` with the one method `auwlaGl`. The page\'s side is done' },
  webview: { notYet: 'Lynx has it, and it is not seen yet' },
};

/** What the page is given as it starts (`StartData` in `lynx/page.ts`) by Android and not by `PageScreen.swift`, and why. */
export const START: Readonly<Record<string, Compared>> = {
  apiStates: { notYet: 'comes with the phone features' },
  history: { notNeeded: 'only for `auwla android --watch`' },
  openAt: { notYet: 'comes with the notifications: the page that a press opens. Also that of a link of the web (`LinkScreen`)' },
};

/** What the page tells its host (`HostBridgeModule.java`) that `PageScreen.swift` does not take, and why. */
export const MESSAGES: Readonly<Record<string, Compared>> = {
  'host-call': { notYet: 'comes with the phone features' },
};
