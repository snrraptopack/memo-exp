/**
 * The elements with a part of their own in an Android app: those Lynx has as a library, and `<canvas>`, which is ours.
 *
 * Every element that is more than a box or some words has a folder here: its kind (`lynx/tree/native-kind.ts`), and all
 * that it does. `lynx/tree/elements.ts` has the kinds by their tags. One with a part in the app has these beside that:
 *
 *     about.ts      how the build finds that an app uses it, and the libraries it needs
 *     android/      the class that registers it. What differs between debug builds and releases is in
 *                   `debug/` and `release/` in there
 *
 * An Android app gets only the ones it uses, as with the native APIs (`apis/index.ts`). The desktop's Lynx has its
 * elements built in. The text fields are in every app, so theirs is part of the Android project itself.
 *
 * To add such a one, make its folder, and name it here and in `lynx/tree/elements.ts`.
 *
 * Three have no tag: `blur`, which a box becomes by its style, `tiles`, which is Lynx's own `view` drawn right in an app that
 * needs it, and `webgl`, through which a `<canvas>` is drawn on by the phone's graphics chip.
 */
import { blur } from './blur/about.ts';
import { canvas } from './canvas/about.ts';
import type { NativeElement } from './element.ts';
import { refresh } from './refresh/about.ts';
import { svg } from './svg/about.ts';
import { tiles } from './tiles/about.ts';
import { video } from './video/about.ts';
import { webgl } from './webgl/about.ts';
import { webview } from './webview/about.ts';

export type { NativeElement };

export const NATIVE_ELEMENTS: readonly NativeElement[] = [svg, refresh, video, blur, webview, canvas, webgl, tiles];
