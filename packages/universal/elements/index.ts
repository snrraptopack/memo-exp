/**
 * The elements that take more than one of Lynx's own (`lynx/tree/elements.ts` has the kind of every element).
 *
 * Each has a folder with all that belongs to it. For one that Lynx has as a library of its own on Android, that is also
 *
 *     about.ts      how the build finds that an app uses it, and the libraries it needs
 *     android/      the class that registers it. What differs between debug builds and releases is in
 *                   `debug/` and `release/` in there
 *
 * An Android app gets only the ones it uses, as with the native APIs (`apis/index.ts`). The desktop's Lynx has its
 * elements built in. The text fields are in every app, so theirs is part of the Android project itself.
 *
 * To add such a one, make its folder, name it here, and give it a kind in `lynx/tree/elements.ts`.
 */
import { blur } from './blur/about.ts';
import type { NativeElement } from './element.ts';
import { refresh } from './refresh/about.ts';
import { svg } from './svg/about.ts';
import { video } from './video/about.ts';
import { webview } from './webview/about.ts';

export type { NativeElement };

export const NATIVE_ELEMENTS: readonly NativeElement[] = [svg, refresh, video, blur, webview];
