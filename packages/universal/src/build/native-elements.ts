/**
 * Which of the elements that Lynx has as libraries of their own (`elements/index.ts`) an app uses.
 *
 * Nobody lists them. The build looks for each in the finished bundle, as it does for the native APIs
 * (`native-apis.ts`).
 */
import type { UsedByStyles } from '../../elements/element.ts';
import { NATIVE_ELEMENTS, type NativeElement } from '../../elements/index.ts';

/** The elements that `code` uses, and its styles. */
export function usedNativeElements(code: string, byStyles: UsedByStyles = { blurs: false, tiles: false }, drawsText = false): NativeElement[] {
  return NATIVE_ELEMENTS.filter(({ name, usedAs }) => (
    typeof usedAs === 'string' ? byStyles[usedAs] : usedAs.test(code) || (name === 'svg' && drawsText)
  ));
}

/**
 * Whether `code`, an app's own modules, has a drawing written as text, for an element's `innerHTML`. Not to be
 * asked of a bundle: the page's own code writes drawings so too.
 */
export function drawsSvgText(code: string): boolean {
  return /["'`]\s*<svg[\s>]/.test(code);
}
