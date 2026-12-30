/**
 * `navigator.wakeLock` on a phone: the screen stays on while someone reads a recipe or follows a map.
 *
 * As on the web, each lock ends when the app is left, and the app asks for another once it is back.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API
 */
import { callHost } from '../../lynx/host/host-calls';
import { pageDocument } from '../../lynx/window/document';

export function installWakeLock(navigator: Record<string, unknown>): void {
  /** The locks not released yet. The screen may go dark once there is none. */
  const held = new Set<WakeLockSentinel>();

  class WakeLockSentinel extends EventTarget {
    readonly type = 'screen';
    onrelease: ((event: Event) => unknown) | null = null;

    get released(): boolean {
      return !held.has(this);
    }

    async release(): Promise<void> {
      if (held.delete(this)) {
        const event = new Event('release');
        this.onrelease?.(event);
        this.dispatchEvent(event);
        if (held.size === 0) {
          await callHost('wakelock', 'keepOn', false);
        }
      }
    }
  }

  pageDocument.addEventListener('visibilitychange', () => {
    if (pageDocument.visibilityState === 'hidden') {
      // Copied: releasing one takes it out.
      for (const lock of [...held]) {
        lock.release().catch(() => undefined);
      }
    }
  });

  navigator.wakeLock = {
    async request(type = 'screen'): Promise<WakeLockSentinel> {
      if (type !== 'screen') {
        throw new TypeError(`auwla: a wake lock can only be for the screen, not for "${String(type)}".`);
      }
      if (pageDocument.visibilityState === 'hidden') {
        throw new DOMException('the app is not in front.', 'NotAllowedError');
      }
      const lock = new WakeLockSentinel();
      held.add(lock);
      try {
        await callHost('wakelock', 'keepOn', true);
      } catch (error) {
        held.delete(lock);
        throw error;
      }
      return lock;
    },
  };
}
