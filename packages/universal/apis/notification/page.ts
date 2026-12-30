/**
 * `Notification` on a native host: a message outside the app, which opens it when pressed.
 *
 *     if (await Notification.requestPermission() === 'granted') {
 *       new Notification('Ama', { body: 'See you at six', tag: 'room-7' });
 *     }
 *
 * The app shows it itself, so only while it runs: in front, or for a while after it was left. News that
 * must arrive when the app is closed needs a push from a server.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/Notification
 */
import { callHost, onHostEvent } from '../../lynx/host/host-calls';
import { pageDocument } from '../../lynx/window/document';

/** What the person said about them. `default`: nothing yet. */
type Permission = 'default' | 'granted' | 'denied';

interface Options {
  readonly body?: string;
  /** One with the same tag takes the place of the last. */
  readonly tag?: string;
  /** Without a sound or a buzz. */
  readonly silent?: boolean | null;
  /** Anything of the app's own, to find again in `onclick`. */
  readonly data?: unknown;
}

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
    const { key } = event as { readonly key: string };
    const pressed = shown.get(key);
    shown.delete(key);
    pressed?.tell('click');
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
    readonly silent: boolean;
    readonly data: unknown;
    onclick: ((event: Event) => unknown) | null = null;
    onshow: ((event: Event) => unknown) | null = null;
    onclose: ((event: Event) => unknown) | null = null;
    onerror: ((event: Event) => unknown) | null = null;

    private readonly key: string;

    constructor(readonly title: string, options: Options = {}) {
      super();
      this.title = String(title);
      this.body = options.body ?? '';
      this.tag = options.tag ?? '';
      this.silent = options.silent === true;
      this.data = options.data ?? null;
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
        await callHost('notification', 'show', { key: this.key, title: this.title, body: this.body, silent: this.silent });
        this.tell('show');
      } catch {
        shown.delete(this.key);
        this.tell('error');
      }
    }

    /** @internal Send the event `type`, to `on<type>` too. */
    tell(type: 'click' | 'show' | 'close' | 'error'): void {
      const event = new Event(type);
      this[`on${type}`]?.(event);
      this.dispatchEvent(event);
    }
  }

  (globalThis as unknown as Record<string, unknown>).Notification = NativeNotification;
}
