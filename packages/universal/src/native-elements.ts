/**
 * The elements Lynx has as libraries of their own, and which of them an app uses.
 *
 * An Android app gets only the ones it uses: Lynx's library, and the class that registers the
 * element. Nobody lists them. The build looks for each in the finished bundle, as it does for the
 * native APIs (`native-apis.ts`). The desktop's Lynx has its elements built in.
 *
 * To add one: its kind in `lynx/elements.ts`, its Java in `android-elements/<name>/`, and its line
 * here. The text fields are in every app, so they are part of the Android project itself.
 */

/** One of the elements. */
export interface NativeElement {
  /** Its folder in `android-elements/`. */
  readonly name: string;
  /** What an app writes to have it, for messages. */
  readonly title: string;
  /** How its use shows in an app's finished code. */
  readonly usedAs: RegExp;
  /** The library Android gets it from: `org.lynxsdk.lynx:<library>`, in the version of Lynx itself. */
  readonly library: string;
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
    behaviors: ['SvgBehavior'],
  },
];

/** The elements `code` uses. */
export function usedNativeElements(code: string): NativeElement[] {
  return NATIVE_ELEMENTS.filter(({ usedAs }) => usedAs.test(code));
}
