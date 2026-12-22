/** What the person chose for the app itself. Kept on the device, as the journal is. */
import { storage } from '@auwla/universal/storage';

/** The look they want: always light, always dark, or whatever their phone has. */
export type Look = 'phone' | 'light' | 'dark';

const LOOK = 'look';
const LOCK = 'lock';
const BUZZ = 'buzz';

/** Plain data with functions beside it, as the journal is (`journal.ts`). */
export const settings = {
  look: 'phone' as Look,
  /** Whether the app asks for a finger before it opens. */
  lock: false,
  /** Whether presses are felt. */
  buzz: true,
};

/** Read what the device has. The app does it as it starts. */
export function openSettings(): void {
  settings.look = storage.get<Look>(LOOK, 'phone');
  settings.lock = storage.get(LOCK, false);
  settings.buzz = storage.get(BUZZ, true);
}

export function setLook(look: Look): void {
  settings.look = look;
  storage.set(LOOK, look);
}

export function setLock(lock: boolean): void {
  settings.lock = lock;
  storage.set(LOCK, lock);
}

export function setBuzz(buzz: boolean): void {
  settings.buzz = buzz;
  storage.set(BUZZ, buzz);
}

/** A light tap under the finger, on a phone, for someone who wants them. */
export function tap(): void {
  if (settings.buzz) {
    navigator.vibrate?.(10);
  }
}
