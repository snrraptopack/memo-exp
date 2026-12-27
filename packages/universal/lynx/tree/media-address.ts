/**
 * Where a picture, a film or a sound named in the markup is. In a browser `/media/12` is on the page's own server. A
 * native page comes from its bundle, so there the app's server is put before it (`window/location.ts`).
 *
 * On desktop Lynxtron, the host also provides a loopback `mediaBase` (`desktop/media-proxy.js`) so
 * Lynxtron's built-in image and media loaders send the app's session cookies.
 *
 * A picture that the app imports is in the bundle as a `data:` URL, and stays as it is. So are those of `public/` in an app
 * without a server (`src/build/public-files.ts`), by the addresses they have in a browser.
 */
const publicFiles = new Map<string, string>();

/** Have these addresses of the app's own server be found in the bundle: `{ '/logo.png': 'data:…' }`. */
export function givePublicFiles(files: Readonly<Record<string, string>>): void {
  Object.entries(files).forEach(([address, file]) => publicFiles.set(address, file));
}

let mediaBase: string | undefined;

/** Route same-origin media requests through the host's authenticated loopback proxy (`page.ts`). */
export function setMediaBase(base: string | undefined): void {
  mediaBase = base === undefined ? undefined : base.replace(/\/+$/, '');
}

export function mediaAddress(address: string | null): string {
  const inBundle = publicFiles.size === 0 ? undefined : publicFiles.get(address?.split(/[?#]/)[0] ?? '');
  if (inBundle !== undefined) {
    return inBundle;
  }
  const server = (globalThis as { readonly location?: { readonly origin: string; readonly href: string } }).location;
  if (address === null || address === '' || server === undefined) {
    return address ?? '';
  }
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(address);
  const resolved = hasScheme
    ? address
    : address.startsWith('/') && !address.startsWith('//')
      ? server.origin + address
      : new URL(address, server.href).href;
  if (mediaBase !== undefined && resolved.startsWith(`${server.origin}/`)) {
    return mediaBase + resolved.slice(server.origin.length);
  }
  return resolved;
}
