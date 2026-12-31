/**
 * What a page asks of the device: the web's APIs that a native app needs its host for, and the few of our own.
 *
 * Each has a folder with all that belongs to it:
 *
 *     about.ts      how the build finds that an app uses it, and what Android needs for it
 *     page.ts       what it adds to the page, over calls to the host (`lynx/host/host-calls.ts`)
 *     android/      the class that answers those calls on a phone, with its resources (`res/`) and its
 *                   part of the app's manifest (`manifest.xml`), unless a phone's page can do it alone
 *     desktop.js    the desktop's answers, if a PC can do it. A page there has none of it otherwise
 *     app.ts        the module an app imports, for one the web has no name for
 *
 * To add one, make such a folder, and name it here and in `desktop/host-calls.js`.
 */
import type { NativeApi } from './api.ts';
import { battery } from './battery/about.ts';
import { clipboard } from './clipboard/about.ts';
import { contacts } from './contacts/about.ts';
import { download } from './download/about.ts';
import { files } from './files/about.ts';
import { letters } from './letters/about.ts';
import { locales } from './locales/about.ts';
import { location } from './location/about.ts';
import { locationHidden } from './location-hidden/about.ts';
import { notification } from './notification/about.ts';
import { permissions } from './permissions/about.ts';
import { pictures } from './pictures/about.ts';
import { plugins } from './plugins/about.ts';
import { push } from './push/about.ts';
import { random } from './random/about.ts';
import { share } from './share/about.ts';
import { unlock } from './unlock/about.ts';
import { vibrate } from './vibrate/about.ts';
import { wakelock } from './wakelock/about.ts';
import { window } from './window/about.ts';

export type { NativeApi };

export const NATIVE_APIS: readonly NativeApi[] = [
  clipboard,
  share,
  vibrate,
  location,
  // Adds to what the one above put on the page.
  locationHidden,
  notification,
  push,
  permissions,
  files,
  unlock,
  locales,
  random,
  download,
  pictures,
  letters,
  wakelock,
  contacts,
  battery,
  window,
  plugins,
];
