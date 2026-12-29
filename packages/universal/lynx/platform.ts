/** Which kind of device the page runs on, for the few things that differ. Every such question is asked here. */

/** What Lynx says of the device it runs on, on every thread. */
declare const SystemInfo: { readonly platform: string };

/** A phone or a tablet, and not a window on a desktop. */
export function isPhone(): boolean {
  const { platform } = SystemInfo;
  return platform === 'Android' || platform === 'iOS' || platform === 'android' || platform === 'ios';
}

/** An Android phone, for what only Lynx's Android has. */
export function isAndroid(): boolean {
  return SystemInfo.platform === 'Android';
}

/** How many of the screen's pixels there are for one of the page's. */
export function pixelRatio(): number {
  const { pixelRatio: ratio } = (globalThis as { readonly SystemInfo?: { readonly pixelRatio?: number } }).SystemInfo ?? {};
  return typeof ratio === 'number' && ratio > 0 ? ratio : 1;
}
