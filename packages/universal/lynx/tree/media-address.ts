/**
 * Where a picture, a film or a sound named in the markup is. In a browser `/media/12` is on the page's own server. A
 * native page comes from its bundle, so there the app's server is put before it (`web-platform/location.ts`).
 *
 * On desktop Lynxtron, the host also provides a loopback `mediaBase` (`desktop/media-proxy.js`) so
 * Lynxtron's built-in image and media loaders send the app's session cookies.
 *
 * A picture that the app imports is in the bundle as a `data:` URL, and stays as it is.
 */
let mediaBase: string | undefined;

/** Route same-origin media requests through the host's authenticated loopback proxy (`page.ts`). */
export function setMediaBase(base: string | undefined): void {
  mediaBase = base === undefined ? undefined : base.replace(/\/+$/, '');
}

export function mediaAddress(address: string | null): string {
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
