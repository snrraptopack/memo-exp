/**
 * The safe area: how much of each edge of the screen the phone draws over, with its status bar,
 * its navigation bar or a camera cutout.
 *
 * An app's CSS reads the sizes as it does in a browser, `env(safe-area-inset-top)`. Lynx on
 * Android gives those no value, so the native build writes each as a CSS variable instead
 * (`src/css/css-insets.ts`), and the page sets the variables on its root element here:
 *
 *     padding-top: env(safe-area-inset-top)   →   padding-top: var(--auwla-safe-area-inset-top, 0px)
 *
 * And where a style wants the most of such a size and a length, `max(16px, env(safe-area-inset-top))`, a variable that
 * is that, as Lynx cannot work it out: `var(--auwla-safe-area-inset-top-least-16, 16px)`.
 *
 * The host sends the sizes in the page's start data, and again each time they change, as when the
 * phone is turned (`page.ts`). A host that sends none, such as the desktop's, leaves them at zero,
 * which is what a browser gives a screen with nothing over it.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { GROUND_VARIABLE, insetVariable, TITLE_BAR_VARIABLE, type LeastInset } from '../../src/shared/lynx-names';
import { pageVariables } from './sticky';
import { PAGE_RENEWAL_STYLE } from '../styles/inherited';
import { leastInsets } from '../styles/style-notes';

/** The size of each edge the phone draws over, in CSS pixels. */
export interface SafeArea {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

const EDGE = String.raw`\benv\(\s*safe-area-inset-(top|right|bottom|left)\s*(?:,[^()]*)?\)`;
/** `env(safe-area-inset-<edge>)`, with or without a fallback, which a known name never uses. */
const SAFE_AREA_ENV = new RegExp(EDGE, 'g');
/** The most of that and a length, either first. */
const SAFE_AREA_LEAST = new RegExp(String.raw`\bmax\(\s*(?:([\d.]+)px\s*,\s*${EDGE}|${EDGE}\s*,\s*([\d.]+)px)\s*\)`, 'g');

/** The page's inline styles: these sizes, what a desktop's window gives it, and what the app sets on `<html>` itself (`document.ts`). */
let sizes = '';
let ofWindow = '';
let own = '';
/** The variables that the page's own pictures come from (`styles/gradients.ts`). */
let pictures = '';

/** Where the sizes were set last, and what they were, for a style that comes to ask for another. */
let shown: { readonly page: ElementRef; readonly area: SafeArea } | undefined;
/** The ones that an element's own style asks for, by the names of their variables. The build knows the others. */
const asked = new Map<string, LeastInset>();

/** What the page's own `style` says now, which may be variables that styles in it take. */
export function pageStyle(): string {
  return `${sizes} ${own}`;
}

/** Give the page's root element its inline styles, all at once: they replace those from before. */
export function showPageStyle(page: ElementRef): void {
  __SetInlineStyles(page, `${PAGE_RENEWAL_STYLE} ${pageVariables()} ${ofWindow}${sizes} ${pictures}${own}`.trim());
}

export function setPagePictures(page: ElementRef, variables: string): void {
  if (variables !== pictures) {
    pictures = variables;
    showPageStyle(page);
  }
}

/** Set the sizes on the page's root element, where every element's style finds them. */
export function setSafeArea(page: ElementRef, area: SafeArea): void {
  shown = { page, area };
  const edges = (['top', 'right', 'bottom', 'left'] as const).map((edge): LeastInset => ({ edge, least: 0 }));
  sizes = [...edges, ...leastInsets(), ...asked.values()]
    .map((inset) => `${insetVariable(inset)}: ${Math.max(area[inset.edge], inset.least)}px;`)
    .join(' ');
  showPageStyle(page);
}

/**
 * Lay `ground` under the whole page of a desktop's window. The build's first styles take it from there (`DESKTOP_GROUND`,
 * `native-build.ts`). `buttons` is how much of the upper left corner the window's own buttons are over, where the page draws the
 * title bar (`env(titlebar-area-x)`, `src/css/css-insets.ts`).
 */
export function setOfWindow(page: ElementRef, ground: string, buttons: { readonly width: number; readonly height: number } | undefined): void {
  const area = buttons === undefined ? {} : { x: `${buttons.width}px`, y: '0px', width: `calc(100% - ${buttons.width}px)`, height: `${buttons.height}px` };
  const style = `${GROUND_VARIABLE}: ${ground}; ${Object.entries(area).map(([name, size]) => `${TITLE_BAR_VARIABLE}-${name}: ${size}; `).join('')}`;
  if (style !== ofWindow) {
    ofWindow = style;
    showPageStyle(page);
  }
}

/** Set the app's own styles there, `document.documentElement.style`. Kept for when there is a page. */
export function setOwnPageStyle(page: ElementRef | undefined, style: string): void {
  if (style !== own) {
    own = style;
    if (page !== undefined) {
      showPageStyle(page);
    }
  }
}

/** An element's own `style` text, with the safe area's sizes as the variables they are here. */
export function withSafeAreaVariables(style: string): string {
  // Most styles name none, and this runs each time one changes.
  if (!style.includes('env(')) {
    return style;
  }
  return style
    .replace(SAFE_AREA_LEAST, (_, first?: string, after?: string, before?: string, last?: string) => {
      const inset: LeastInset = { edge: (after ?? before) as LeastInset['edge'], least: Number(first ?? last) };
      ask(inset);
      return `var(${insetVariable(inset)}, ${inset.least}px)`;
    })
    .replace(SAFE_AREA_ENV, (_, edge: LeastInset['edge']) => `var(${insetVariable({ edge, least: 0 })}, 0px)`);
}

/** Have the page set the variable for `inset`, if it does not yet. */
function ask(inset: LeastInset): void {
  const name = insetVariable(inset);
  if (inset.least > 0 && !asked.has(name)) {
    asked.set(name, inset);
    if (shown !== undefined) {
      setSafeArea(shown.page, shown.area);
    }
  }
}
