/** Which links the router leaves to the browser. Both browser hosts follow the same rule. */

/** The link a click was on, also when it was on something inside the link or in a shadow tree. */
export function clickedLink(event: Event): HTMLAnchorElement | null {
  const inPath = event.composedPath().find(
    target => target instanceof HTMLAnchorElement && target.hasAttribute('href'),
  ) as HTMLAnchorElement | undefined;
  if (inPath !== undefined) return inPath;
  return event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
}

/**
 * Whether the browser follows `link` itself: a download, another tab or frame, or `rel="external"`,
 * an address of this site that isn't a page of the app, such as a route that signs in with GitHub.
 */
export function belongsToBrowser(link: HTMLAnchorElement): boolean {
  return link.hasAttribute('download')
    || (link.target !== '' && link.target.toLowerCase() !== '_self')
    || link.relList.contains('external');
}
