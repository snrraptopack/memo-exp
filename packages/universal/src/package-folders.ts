/**
 * Where this package's folders are that are not built into `dist/`. The build bundles files of `lynx/`, `apis/` and
 * `elements/` into an app and copies `android/` into its Android project, and the desktop app runs `desktop/`.
 *
 * This file has to stay at the top of `src/`, and so of `dist/`: the package's own folder is one up from either.
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { asOnDisk } from './build/disk-path.ts';

const PACKAGE_FOLDER = asOnDisk(fileURLToPath(new URL('..', import.meta.url)));

/** A file of this package by its place in it, `lynx/page.ts`, as generated code imports it. */
export function packageFile(path: string): string {
  return join(PACKAGE_FOLDER, path).replaceAll('\\', '/');
}

/** What runs in an app's page. */
export const LYNX_FOLDER = join(PACKAGE_FOLDER, 'lynx');

/** What a page asks of the device:each API in a folder of its name, with its page's side, Android's and the desktop's. */
export const APIS_FOLDER = join(PACKAGE_FOLDER, 'apis');

/** The elements that are more than one of Lynx's own: each in a folder of its name. */
export const ELEMENTS_FOLDER = join(PACKAGE_FOLDER, 'elements');

/** The Android project that every app's is made from. */
export const ANDROID_FOLDER = join(PACKAGE_FOLDER, 'android');

/** The iPhone app that every app's is made from, and Auwla's icon for one without its own. */
export const IOS_APP_FOLDER = join(PACKAGE_FOLDER, 'ios', 'App');
export const IOS_ICON = join(PACKAGE_FOLDER, 'ios', 'icon.png');

/** The script that opens an app in a desktop window, which Lynxtron runs. */
export const DESKTOP_HOST = join(PACKAGE_FOLDER, 'desktop', 'desktop.js');
