/**
 * Links that lead out of the app: another site, an email address, a phone number. The host opens
 * each in the app the person uses for it, and this one stays as it is.
 *
 * A pressed `<a href>` comes here when it is not one of the app's own pages (`router.ts`,
 * `native-tree.ts`), and so does `location.assign` (`web-platform/location.ts`).
 */

let open: ((url: string) => void) | null = null;

/** Set how the host is asked, or clear it with null (`page.ts`). */
export function setLinkOpener(opener: ((url: string) => void) | null): void {
  open = opener;
}

/** Ask the host to open `url` outside the app. */
export function openLink(url: string): void {
  open?.(url);
}
