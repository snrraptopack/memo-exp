/**
 * The elements that Lynx has as a library of its own on Android.
 *
 * Every element that is more than a box or some words has a folder here: its kind (`lynx/tree/native-kind.ts`), and all
 * that it does. `lynx/tree/elements.ts` has the kinds by their tags. One with a library has these beside that:
 *
 *     about.ts      how the build finds that an app uses it, and the libraries it needs
 *     android/      the class that registers it. What differs between debug builds and releases is in
 *                   `debug/` and `release/` in there
 *
 * An Android app gets only the ones it uses, as with the native APIs (`apis/index.ts`). The desktop's Lynx has its
 * elements built in. The text fields are in every app, so theirs is part of the Android project itself.
 *
 * To add such a one, make its folder, and name it here and in `lynx/tree/elements.ts`.
 */
import { blur } from './blur/about.ts';
import type { NativeElement } from './element.ts';
import { refresh } from './refresh/about.ts';
import { svg } from './svg/about.ts';
import { video } from './video/about.ts';
import { webview } from './webview/about.ts';

export type { NativeElement };

export const NATIVE_ELEMENTS: readonly NativeElement[] = [svg, refresh, video, blur, webview];
