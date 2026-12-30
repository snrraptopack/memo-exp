/**
 * What browsers have, or a web standard says, and TypeScript's own `lib.dom` does not name yet, and the few options that Auwla adds to
 * a web API for a phone. An app that Auwla also builds for a phone has these there (`packages/universal/apis/`), so its code needs
 * their types. Types only. Take one out once `lib.dom` has it.
 */
export {};

declare global {
  interface NotificationOptions {
    /** The page that a press opens, also when the app was closed meanwhile: `/alert/7`. https://notifications.spec.whatwg.org/ */
    navigate?: string | URL;
    /** Whether one that takes the place of another with its `tag` makes a sound again. */
    renotify?: boolean;
  }

  interface Notification {
    /** The whole address of the page that a press opens, or an empty text. */
    readonly navigate: string;
  }

  interface PositionOptions {
    /**
     * For `watchPosition` in an Auwla app on a phone: go on while the screen is off or another app is in front, and show the person this
     * text as long as it goes on: `'Ama can see where you are.'`. Not a web standard. A browser ignores it, and stops there.
     */
    whileHidden?: string;
  }

  interface Window {
    /**
     * News from the app's server while the app is closed, without a service worker: in Safari, and in an Auwla app on a phone. Look
     * first whether it is there: `'pushManager' in window`. https://www.w3.org/TR/push-api/#pushmanagerattribute-mixin
     */
    readonly pushManager: PushManager;
  }

  /** Look first whether it is there: `'contacts' in navigator`, `'getBattery' in navigator`. */
  interface Navigator {
    /** https://developer.mozilla.org/en-US/docs/Web/API/Contact_Picker_API */
    readonly contacts: ContactsManager;
    /** https://developer.mozilla.org/en-US/docs/Web/API/Battery_Status_API */
    getBattery(): Promise<BatteryManager>;
  }

  type ContactProperty = 'address' | 'email' | 'icon' | 'name' | 'tel';

  interface ContactInfo {
    readonly address?: readonly unknown[];
    readonly email?: readonly string[];
    readonly icon?: readonly Blob[];
    readonly name?: readonly string[];
    readonly tel?: readonly string[];
  }

  interface ContactsManager {
    /** What this device can give of someone. */
    getProperties(): Promise<ContactProperty[]>;
    /** Opens the device's own list. Gives those the person chose, or an empty list when they went back. */
    select(properties: readonly ContactProperty[], options?: { readonly multiple?: boolean }): Promise<ContactInfo[]>;
  }

  interface BatteryManager extends EventTarget {
    readonly charging: boolean;
    /** Seconds until it is full. `Infinity` when nobody knows. */
    readonly chargingTime: number;
    /** Seconds until it is empty. `Infinity` when nobody knows. */
    readonly dischargingTime: number;
    /** From 0 to 1. */
    readonly level: number;
    onchargingchange: ((event: Event) => unknown) | null;
    onchargingtimechange: ((event: Event) => unknown) | null;
    ondischargingtimechange: ((event: Event) => unknown) | null;
    onlevelchange: ((event: Event) => unknown) | null;
  }
}
