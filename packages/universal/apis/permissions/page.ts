/**
 * `navigator.permissions` on a native host: what the person allows the app, without asking them.
 *
 *     const allowed = await navigator.permissions.query({ name: 'geolocation' });
 *     allowed.onchange = () => { … };
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/Permissions_API
 */
import { setSettingsBackend } from '@auwla/universal/permissions';
import { callHost, onHostEvent } from '../../lynx/host/host-calls';
import { isPhone } from '../../lynx/platform';
import { Event, EventTarget } from '../../lynx/web-platform/events';
import { pageDocument } from '../../lynx/window/document';

/** `prompt`: asking shows the person a question. `denied`: it would not. */
type State = 'granted' | 'prompt' | 'denied';

/** What a native app can be asked about. A browser refuses a name it does not know, too. */
const NAMES = ['geolocation', 'notifications', 'clipboard-read', 'clipboard-write', 'persistent-storage'];

const stateOf = async (name: string) => await callHost('permissions', 'state', name) as State;

/** Those with a listener, which hear when the person changes their mind. */
const followed = new Set<NativePermissionStatus>();

/** The web's `PermissionStatus`. */
class NativePermissionStatus extends EventTarget {
  private handler: ((event: Event) => unknown) | null = null;
  private hasListeners = false;

  constructor(readonly name: string, public state: State) {
    super();
    super.addEventListener('change', (event) => this.handler?.(event));
  }

  get onchange(): ((event: Event) => unknown) | null {
    return this.handler;
  }

  set onchange(handler: ((event: Event) => unknown) | null) {
    this.handler = handler;
    if (handler !== null) {
      followed.add(this);
    } else if (!this.hasListeners) {
      followed.delete(this);
    }
  }

  override addEventListener(...listener: Parameters<EventTarget['addEventListener']>): void {
    super.addEventListener(...listener);
    this.hasListeners = true;
    followed.add(this);
  }

  /** The host says it is `state` now. */
  turnTo(state: State): void {
    if (state !== this.state) {
      this.state = state;
      this.dispatchEvent(new Event('change'));
    }
  }
}

/** Ask again after those that someone listens to: the person has answered a question, or may come from the phone's settings. */
async function askAgain(): Promise<void> {
  for (const name of new Set([...followed].map((status) => status.name))) {
    const state = await stateOf(name);
    [...followed].filter((status) => status.name === name).forEach((status) => status.turnTo(state));
  }
}

export function installPermissions(navigator: Record<string, unknown>): void {
  onHostEvent('permissions', () => void askAgain());
  pageDocument.addEventListener('visibilitychange', () => {
    if (pageDocument.visibilityState === 'visible') {
      void askAgain();
    }
  });

  navigator.permissions = {
    async query({ name }: { readonly name: string }): Promise<NativePermissionStatus> {
      if (!NAMES.includes(name)) {
        throw new TypeError(`auwla: a native app has no permission called "${name}". There are: ${NAMES.join(', ')}.`);
      }
      return new NativePermissionStatus(name, await stateOf(name));
    },
  };

  // A PC has no such page for one app.
  if (isPhone()) {
    setSettingsBackend({
      openSettings: async () => {
        await callHost('permissions', 'settings');
      },
    });
  }
}
