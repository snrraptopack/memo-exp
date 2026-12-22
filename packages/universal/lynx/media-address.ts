/**
 * Where a picture, a film or a sound named in the markup is. In a browser `/media/12` is on the page's own server. A
 * native page comes from its bundle, so there the app's server is put before it (`web-platform/location.ts`).
 *
 * A picture that the app imports is in the bundle as a `data:` URL, and stays as it is.
 */
export function mediaAddress(address: string | null): string {
  const server = (globalThis as { readonly location?: { readonly origin: string; readonly href: string } }).location;
  if (address === null || address === '' || server === undefined || /^[a-z][a-z\d+.-]*:/i.test(address)) {
    return address ?? '';
  }
  return address.startsWith('/') && !address.startsWith('//') ? server.origin + address : new URL(address, server.href).href;
}
