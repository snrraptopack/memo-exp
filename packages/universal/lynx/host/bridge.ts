/**
 * The bridge from the background thread to the app's host, which takes the page's messages: the
 * window title and menus, the saved values that changed, and a request to leave the app (`page.ts`).
 *
 * - The Android app (`android/`) registers its own module, `NativeModules.AuwlaHost.send`.
 * - Lynxtron's desktop host has `NativeModules.bridge.send`.
 *
 * Another Lynx host, such as Lynx Explorer on a phone or Lynx's web renderer, has neither, or a
 * `bridge` module of its own without `send`; there this gives `undefined`.
 */
export function hostBridgeSend(): ((channel: string, value: unknown) => void) | undefined {
  if (typeof NativeModules === 'undefined') {
    return undefined;
  }

  for (const name of ['AuwlaHost', 'bridge']) {
    const module = NativeModules[name] as { send?: unknown } | undefined;
    if (typeof module?.send === 'function') {
      const send = module.send as (channel: string, value: unknown) => void;
      return (channel, value) => {
        send(channel, value);
      };
    }
  }

  return undefined;
}
