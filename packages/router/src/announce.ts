/**
 * After a client navigation a screen reader hears the new page's title (FINALIZE N5). A page load
 * says it by itself; a navigation that only swaps the page's content says nothing, so someone who
 * can't see the screen doesn't know the page changed.
 *
 * The router calls `announce` when a connected browser runtime moves to another pathname: a link,
 * `navigate()`, Back or Forward. A change of query or hash alone stays on the page and says nothing.
 * Once the new page has rendered (`ready`), and its `<head>` has set the title, the title goes into a
 * visually hidden live region, created on first use. Focus stays where it was, on purpose
 * (`f2efb822`): the framework doesn't move it.
 */

export interface PageAnnouncer {
  /** The page changed; say its title once it has rendered. */
  announce(ready?: Promise<void>): void;
  dispose(): void;
}

/** Visually hidden, yet read: the usual pattern for content only assistive technology needs. */
const HIDDEN = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0';

export function createPageAnnouncer(doc: Document | undefined): PageAnnouncer {
  let region: HTMLElement | null = null;
  let generation = 0;

  const liveRegion = (): HTMLElement | null => {
    if (region !== null && region.isConnected) return region;
    if (doc?.body == null) return null;
    region = doc.createElement('div');
    region.setAttribute('aria-live', 'assertive');
    region.setAttribute('aria-atomic', 'true');
    region.setAttribute('data-aw-announcer', '');
    region.setAttribute('style', HIDDEN);
    doc.body.append(region);
    return region;
  };

  return {
    announce(ready) {
      if (doc === undefined) return;
      const current = ++generation;
      // Emptied first, so a page with the same title as the last one is still announced.
      const target = liveRegion();
      if (target !== null) target.textContent = '';
      const say = (): void => {
        if (current !== generation) return;
        // A `<head>` title is written as the page commits; look once that work is done.
        setTimeout(() => {
          if (current !== generation) return;
          const text = doc.title.trim() || doc.querySelector('h1')?.textContent?.trim() || '';
          const live = liveRegion();
          if (live !== null && text !== '') live.textContent = text;
        }, 0);
      };
      if (ready === undefined) say();
      else void ready.then(say, say);
    },
    dispose() {
      generation++;
      region?.remove();
      region = null;
    },
  };
}
