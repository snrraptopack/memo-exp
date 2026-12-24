/**
 * The elements Lynx has as libraries of their own, and which of them an app uses.
 *
 * An Android app gets only the ones it uses: Lynx's library, and the class that registers the
 * element. Nobody lists them. The build looks for each in the finished bundle, as it does for the
 * native APIs (`native-apis.ts`). The desktop's Lynx has its elements built in.
 *
 * To add one: its kind in `lynx/tree/elements.ts`, its Java in `android-elements/<name>/`, and its line
 * here. A class that differs between debug builds and releases is in `debug/` and `release/` in there. The text fields are in every app, so they are part of the Android project itself.
 */

/** One of the elements. */
export interface NativeElement {
  /** Its folder in `android-elements/`. */
  readonly name: string;
  /** What an app writes to have it, for messages. */
  readonly title: string;
  /** How its use shows in an app's finished code, or `blurs` when it is the style sheets that show it. */
  readonly usedAs: RegExp | 'blurs';
  /** Lynx's library with it, for Android: `org.lynxsdk.lynx:<library>`, in the version of Lynx itself. */
  readonly library: string;
  /** Libraries it uses and does not bring with it, named in full. Without one, it fails as it runs. */
  readonly needs?: readonly string[];
  /** Libraries for debug builds alone, which a release has no trace of. */
  readonly debugNeeds?: readonly string[];
  /** The classes in its folder that register it with Lynx. */
  readonly behaviors: readonly string[];
}

/** An element in a compiled template: `["svg", ["class", "icon"], …]`. */
function inTemplate(tag: string): RegExp {
  return new RegExp(`\\[\\s*["'\`]${tag}["'\`]\\s*[,\\]]`);
}

export const NATIVE_ELEMENTS: readonly NativeElement[] = [
  {
    name: 'svg',
    title: '<svg>',
    usedAs: inTemplate('svg'),
    library: 'xelement-svg',
    // Lynx's draws with native code it has for phones only. This one draws on the emulator (`EmulatorSvg`).
    debugNeeds: ['com.caverock:androidsvg-aar:1.4'],
    behaviors: ['SvgBehavior'],
  },
  {
    name: 'refresh',
    title: '<ScrollView onRefresh>',
    // Where the listener is set: `setListener(node, "refresh", handler, writes)`, or what is left of that
    // once the bundler has put it in place of its one call: `node.addEventListener("refresh", …)`.
    usedAs: /(?:,|\baddEventListener\()\s*["'`]refresh["'`]\s*,/,
    library: 'xelement-refresh',
    needs: [
      // What Lynx's is made with, which our class for it must see to compile.
      'io.github.scwang90:refresh-layout-kernel:3.0.0-alpha',
      // That one asks of each view under a finger whether it is a `ViewPager2`, and says nowhere that it
      // needs it. Without it every touch failed there, and was lost.
      'androidx.viewpager2:viewpager2:1.0.0',
    ],
    behaviors: ['RefreshBehavior', 'RefreshHeaderBehavior'],
  },
  {
    name: 'video',
    title: '<Video>',
    // The player behind an `<audio>` too (`elements/video/sound.ts`).
    usedAs: inTemplate('(?:video|audio)'),
    library: 'xelement-video',
    behaviors: ['VideoBehavior'],
  },
  {
    name: 'blur',
    title: 'backdrop-filter',
    usedAs: 'blurs',
    library: 'xelement-blur-view',
    behaviors: ['BlurBehavior'],
  },
  {
    name: 'webview',
    title: '<WebView>',
    usedAs: inTemplate('webview'),
    library: 'xelement-webview',
    behaviors: ['WebViewBehavior'],
  },
];

/** The elements `code` uses, and whether its style sheets blur what is behind a view. */
export function usedNativeElements(code: string, blurs = false, drawsText = false): NativeElement[] {
  return NATIVE_ELEMENTS.filter(({ name, usedAs }) => (usedAs === 'blurs' ? blurs : usedAs.test(code) || (name === 'svg' && drawsText)));
}

/**
 * Whether `code`, an app's own modules, has a drawing written as text, for an element's `innerHTML`. Not to be
 * asked of a bundle: the page's own code writes drawings so too.
 */
export function drawsSvgText(code: string): boolean {
  return /["'`]\s*<svg[\s>]/.test(code);
}
