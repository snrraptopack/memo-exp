/** What an element with a part of its own in the Android app says of itself, in the `about.ts` of its folder. */
export interface NativeElement {
  /** Its folder here. */
  readonly name: string;
  /** What an app writes to have it, for messages. */
  readonly title: string;
  /** How its use shows in an app's finished code, or `blurs` when it is the style sheets that show it. */
  readonly usedAs: RegExp | 'blurs';
  /** Lynx's library with it, for Android: `org.lynxsdk.lynx:<library>`, in the version of Lynx itself. None for one that is ours. */
  readonly library?: string;
  /** Libraries it uses and does not bring with it, named in full. Without one, it fails as it runs. */
  readonly needs?: readonly string[];
  /** Libraries for debug builds alone, which a release has no trace of. */
  readonly debugNeeds?: readonly string[];
  /** The classes in its `android/` that register it with Lynx. */
  readonly behaviors: readonly string[];
}

/** An element in a compiled template: `["svg", ["class", "icon"], …]`. */
export function inTemplate(tag: string): RegExp {
  return new RegExp(`\\[\\s*["'\`]${tag}["'\`]\\s*[,\\]]`);
}
