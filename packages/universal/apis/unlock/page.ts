/** The phone's own lock, for `apis/unlock/app.ts`. The phone asks (`UnlockApi.java`), and answers yes or no. */
import { setUnlockBackend } from '@auwla/universal/unlock';
import { callHost } from '../../lynx/host/host-calls';

export function installUnlock(): void {
  setUnlockBackend({
    canUnlock: async () => await callHost('unlock', 'can') === true,
    unlock: async ({ reason }) => await callHost('unlock', 'ask', { reason }) === true,
    hideWhenAway(hide) {
      // Nothing waits for it.
      callHost('unlock', 'hide', { hide }).catch(() => undefined);
    },
  });
}
