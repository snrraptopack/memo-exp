/** What the person chose for the app itself. Kept on the device, as the journal is. */
import { storage } from '@auwla/universal/storage';

/** The look they want: always light, always dark, or whatever their phone has. */
export type Look = 'phone' | 'light' | 'dark';

const LOOK = 'look';
const LOCK = 'lock';
const BUZZ = 'buzz';

class Settings {
  look: Look = 'phone';
  /** Whether the app asks for a finger before it opens. */
  lock = false;
  /** Whether presses are felt. */
  buzz = true;

  /** Read what the device has. The app does it as it starts. */
  open(): void {
    this.look = storage.get<Look>(LOOK, 'phone');
    this.lock = storage.get(LOCK, false);
    this.buzz = storage.get(BUZZ, true);
  }

  setLook(look: Look): void {
    this.look = look;
    storage.set(LOOK, look);
  }

  setLock(lock: boolean): void {
    this.lock = lock;
    storage.set(LOCK, lock);
  }

  setBuzz(buzz: boolean): void {
    this.buzz = buzz;
    storage.set(BUZZ, buzz);
  }
}

export const settings = new Settings();

/** A light tap under the finger, on a phone, for someone who wants them. */
export function tap(): void {
  if (settings.buzz) {
    navigator.vibrate?.(10);
  }
}
