/**
 * `backdrop-filter: blur(12px)`: what lies behind a view shows through it blurred.
 *
 * Lynx has no such CSS. It has an element that does it, `<blur-view>`, and an element can't turn into
 * another. So the build takes the property out of the style sheets and notes which classes asked for it
 * (`src/lynx-css.ts`), and a `<View>` made with those classes is a `<blur-view>` from the start.
 *
 * https://lynxjs.org/api/elements/built-in/blur-view
 */

/** One rule with the property: the classes of the element it selects, and how far it blurs. */
export interface BackdropBlur {
  readonly classes: readonly string[];
  readonly radius: string;
}

let blurs: readonly BackdropBlur[] = [];

/** Set the app's rules, before its first view is made. */
export function setBackdropBlurs(rules: readonly BackdropBlur[]): void {
  blurs = rules;
}

/** How far an element with these classes blurs what is behind it, by the last rule that says so. */
export function backdropBlurOf(classes: string): string | undefined {
  // Most apps have none, and this runs for each view made.
  if (blurs.length === 0) {
    return undefined;
  }
  const own = new Set(classes.split(/\s+/));
  return blurs.findLast((blur) => blur.classes.every((name) => own.has(name)))?.radius;
}
