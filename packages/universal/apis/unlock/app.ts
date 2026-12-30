/**
 * The phone's own lock, for an app that wants to know its owner is holding it: a fingerprint, a face, or
 * the phone's PIN.
 *
 *     import { canUnlock, unlock } from '@auwla/universal/unlock';
 *
 *     if (await canUnlock() && await unlock({ reason: 'Open your journal' })) {
 *       open = true;
 *     }
 *
 * The phone asks, and says only yes or no: the app never sees the fingerprint or the PIN. It guards what
 * the app shows. It does not hide what the app has saved from someone who can read the phone's files.
 *
 * The web has no way to ask this without an account on a server (WebAuthn), and neither does the desktop
 * window here, so on both `canUnlock` says no. A native host that can installs a backend
 * (`apis/unlock/page.ts`).
 */

export interface UnlockOptions {
  /** What the person is unlocking, in a few words. The phone shows it above its own question. */
  readonly reason: string;
}

/** How a host asks. A native one installs its own with `setUnlockBackend`. */
export interface UnlockBackend {
  canUnlock(): Promise<boolean>;
  unlock(options: UnlockOptions): Promise<boolean>;
  hideWhenAway(hide: boolean): void;
}

/** A device whose lock an app cannot use. */
const noLock: UnlockBackend = {
  canUnlock: () => Promise.resolve(false),
  // The name in brackets is also how the native build finds that an app uses this (`native-apis.ts`).
  unlock: () => Promise.reject(new Error('auwla: [auwla-unlock] this device has no lock an app can ask for. Ask `canUnlock()` first.')),
  hideWhenAway: () => {},
};

let backend: UnlockBackend = noLock;

/** Install the host's way to ask. A native page does so before the app mounts; `null` takes it away. */
export function setUnlockBackend(installed: UnlockBackend | null): void {
  backend = installed ?? noLock;
}

/** Whether this device can ask its owner to unlock it: it is a phone, with a fingerprint, a face or a PIN set. */
export function canUnlock(): Promise<boolean> {
  return backend.canUnlock();
}

/** Ask the person to unlock. False when they turn away from it, or are not recognized. */
export function unlock(options: UnlockOptions): Promise<boolean> {
  return backend.unlock(options);
}

/**
 * Keep the app's content out of the phone's list of open apps, which shows a picture of each. Before
 * Android 13 this also stops screenshots. Does nothing where there is no such list.
 */
export function hideWhenAway(hide: boolean): void {
  backend.hideWhenAway(hide);
}
