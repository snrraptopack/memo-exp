/**
 * Lynxtron's bridge from the background thread to the desktop host: `NativeModules.bridge.send`.
 *
 * Another Lynx host, such as Lynx Explorer on a phone or Lynx's web renderer, has no such bridge,
 * or a `bridge` module of its own without `send`; there this gives `undefined`.
 */
export function desktopBridgeSend(): ((channel: string, value: unknown) => void) | undefined {
  if (typeof NativeModules === 'undefined') {
    return undefined;
  }

  const bridge: { send?: unknown } | undefined = NativeModules.bridge;
  if (typeof bridge?.send !== 'function') {
    return undefined;
  }

  return (channel, value) => {
    (bridge.send as (channel: string, value: unknown) => void)(channel, value);
  };
}
