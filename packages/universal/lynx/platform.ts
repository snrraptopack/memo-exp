/** Which kind of device the page runs on, for the few things that differ. */

declare const SystemInfo: { readonly platform: string };

/** A phone or a tablet, and not a window on a desktop. */
export function isPhone(): boolean {
  return /^(?:Android|iOS)$/i.test(SystemInfo.platform);
}
