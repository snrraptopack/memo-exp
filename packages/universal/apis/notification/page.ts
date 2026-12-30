/**
 * `Notification` on a native host: a message outside the app, which opens it when pressed.
 *
 *     if (await Notification.requestPermission() === 'granted') {
 *       new Notification('Ama', { body: 'See you at six', tag: 'room-7', navigate: '/r/room-7' });
 *     }
 *
 * `navigate` is the web's too (https://notifications.spec.whatwg.org/#dom-notificationoptions-navigate): the page that a press
 * opens, also when the app was closed meanwhile. The host then starts the app at it (`StartData.openAt`, `lynx/page.ts`).
 *
 * The app shows it itself, so only while it runs: in front, or for a while after it was left. News that
 * must arrive when the app is closed comes from its server (`apis/push/`).
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/Notification
 */
import { callHost, onHostEvent } from '../../lynx/host/host-calls';
import { pageDocument } from '../../lynx/window/document';
import { currentLocation, openPage } from '../../lynx/window/location';

/** What the person said about them. `default`: nothing yet. */
type Permission = 'default' | 'granted' | 'denied';

interface Options {
  readonly body?: string;
  /** One with the same tag takes the place of the last. */
  readonly tag?: string;
  /** Whether that makes a sound again. */
  readonly renotify?: boolean;
  /** Without a sound or a buzz. */
  readonly silent?: boolean | null;
  /** Anything of the app's own, to find again in `onclick`. */
  readonly data?: unknown;
  /** The page of the app that a press opens. */
  readonly navigate?: string | URL;
}

/** Where the pages of an app without a server are. */
const NO_SERVER = 'http://app.invalid/';

/** The host's name for one without a tag: its own, and none that an earlier run of the app used. */
let lastKey = Date.now();

/** Add `Notification`. `permission` is what the person has said before, as the host knows it. */
export function installNotification(_navigator: Record<string, unknown>, permission: unknown): void {
  let current = (permission ?? 'default') as Permission;

  // The person may come back from the phone's settings, where they turned them on or off.
  pageDocument.addEventListener('visibilitychange', () => {
    if (pageDocument.visibilityState === 'visible') {
      void callHost('notification', 'permission').then((now) => { current = now as Permission; }, () => undefined);
    }
  });

  /** The ones shown, by the host's name for each. */
  const shown = new Map<string, NativeNotification>();

  onHostEvent('notification', (event) => {
    const { key, path } = event as { readonly key: string; readonly path?: string | null };
    const pressed = shown.get(key);
    shown.delete(key);
    // One of an earlier run of the app has nothing left here but its page. As on the web, a handler can keep the app where it is.
    const goesOn = pressed?.tell('click') ?? true;
    const page = pressed?.path ?? path;
    if (goesOn && page) {
      openPage(page);
    }
  });

  class NativeNotification extends EventTarget {
    static get permission(): Permission {
      return current;
    }

    /** Ask the person, who is asked once: later it gives what they said. */
    static async requestPermission(told?: (permission: Permission) => void): Promise<Permission> {
      current = await callHost('notification', 'ask') as Permission;
      told?.(current);
      return current;
    }

    readonly body: string;
    readonly tag: string;
    readonly renotify: boolean;
    readonly silent: boolean;
    readonly data: unknown;
    /** The whole address, or an empty text. */
    readonly navigate: string;
    onclick: ((event: Event) => unknown) | null = null;
    onshow: ((event: Event) => unknown) | null = null;
    onclose: ((event: Event) => unknown) | null = null;
    onerror: ((event: Event) => unknown) | null = null;

    private readonly key: string;
    /** @internal The page as the host keeps it, `/r/room-7`: the app's server may have another address by the time of the press. Empty for none. */
    readonly path: string;

    constructor(readonly title: string, options: Options = {}) {
      super();
      this.title = String(title);
      this.body = options.body ?? '';
      this.tag = options.tag ?? '';
      this.renotify = options.renotify === true;
      this.silent = options.silent === true;
      this.data = options.data ?? null;
      const here = currentLocation()?.href ?? NO_SERVER;
      const page = options.navigate === undefined ? undefined : new URL(options.navigate, here);
      this.navigate = page?.href ?? '';
      this.path = page?.origin === new URL(here).origin ? page.pathname + page.search + page.hash : '';
      this.key = this.tag === '' ? `#${++lastKey}` : this.tag;
      void this.show();
    }

    close(): void {
      if (shown.get(this.key) === this) {
        shown.delete(this.key);
        callHost('notification', 'close', this.key).catch(() => undefined);
        this.tell('close');
      }
    }

    private async show(): Promise<void> {
      try {
        // After the code that made it, so its handlers are there.
        await null;
        if (current !== 'granted') {
          throw new Error('the person has not allowed notifications.');
        }
        shown.set(this.key, this);
        await callHost('notification', 'show', { key: this.key, title: this.title, body: this.body, silent: this.silent, renotify: this.renotify, path: this.path });
        this.tell('show');
      } catch {
        shown.delete(this.key);
        this.tell('error');
      }
    }

    /** @internal Send the event `type`, to `on<type>` too. False when a handler prevented what follows it. */
    tell(type: 'click' | 'show' | 'close' | 'error'): boolean {
      const event = new Event(type, { cancelable: type === 'click' });
      this[`on${type}`]?.(event);
      return this.dispatchEvent(event) && !event.defaultPrevented;
    }
  }

  (globalThis as unknown as Record<string, unknown>).Notification = NativeNotification;
}
