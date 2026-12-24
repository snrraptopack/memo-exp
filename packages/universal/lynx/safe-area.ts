/**
 * The safe area: how much of each edge of the screen the phone draws over, with its status bar,
 * its navigation bar or a camera cutout.
 *
 * An app's CSS reads the sizes as it does in a browser, `env(safe-area-inset-top)`. Lynx on
 * Android gives those no value, so the native build writes each as a CSS variable instead
 * (`src/lynx-css.ts`), and the page sets the variables on its root element here:
 *
 *     padding-top: env(safe-area-inset-top)   →   padding-top: var(--auwla-safe-area-inset-top, 0px)
 *
 * The host sends the sizes in the page's start data, and again each time they change, as when the
 * phone is turned (`page.ts`). A host that sends none, such as the desktop's, leaves them at zero,
 * which is what a browser gives a screen with nothing over it.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { pageVariables } from './sticky';

/** The size of each edge the phone draws over, in CSS pixels. */
export interface SafeArea {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** What each variable's name starts with, before the edge: `--auwla-safe-area-inset-top`. */
const VARIABLE_PREFIX = '--auwla-safe-area-inset-';

/** `env(safe-area-inset-<edge>)`, with or without a fallback, which a known name never uses. */
const SAFE_AREA_ENV = /\benv\(\s*safe-area-inset-(top|right|bottom|left)\s*(?:,[^()]*)?\)/g;

/** The page's inline styles: these sizes, and what the app sets on `<html>` itself (`document.ts`). */
let sizes = '';
let own = '';

/** What the page's own `style` says now, which may be variables that styles in it take. */
export function pageStyle(): string {
  return `${sizes} ${own}`;
}

/** Give the page's root element its inline styles, all at once: they replace those from before. */
export function showPageStyle(page: ElementRef): void {
  __SetInlineStyles(page, `${pageVariables()} ${sizes} ${own}`.trim());
}

/** Set the sizes on the page's root element, where every element's style finds them. */
export function setSafeArea(page: ElementRef, area: SafeArea): void {
  const { top, right, bottom, left } = area;
  const declarations = Object.entries({ top, right, bottom, left })
    .map(([edge, size]) => `${VARIABLE_PREFIX}${edge}: ${size}px;`);
  sizes = declarations.join(' ');
  showPageStyle(page);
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
  return style.includes('env(') ? style.replace(SAFE_AREA_ENV, `var(${VARIABLE_PREFIX}$1, 0px)`) : style;
}
