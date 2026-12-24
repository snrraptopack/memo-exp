/** Which kind of device the page runs on, for the few things that differ. Every such question is asked here. */

/** What Lynx says of the device it runs on, on every thread. */
declare const SystemInfo: { readonly platform: string };

/** A phone or a tablet, and not a window on a desktop. */
export function isPhone(): boolean {
  return /^(?:Android|iOS)$/i.test(SystemInfo.platform);
}

/** An Android phone, for what only Lynx's Android has. */
export function isAndroid(): boolean {
  return SystemInfo.platform === 'Android';
}
