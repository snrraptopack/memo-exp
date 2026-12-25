/** Target only compiler-owned regions inside one remote page owner. */
import type { PageContent } from './page-content';

/**
 * The marker of region `id` in `root`. A compiled page's regions are its numbered elements
 * (`server/src/stream-regions.ts`): the id is the marker comment's data, the region the element
 * after it, as the stream's own patch finds them (`swap`). Before 2026-12-12 only marker ranges
 * (`aw:g:`) were looked for, which a compiled page has none of, so a mounted page never filled in.
 */
function findMarker(root: Element, id: string): Comment | undefined {
  const walker = root.ownerDocument.createTreeWalker(root, 128);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if ((node as Comment).data === id) return node as Comment;
  }
}

/** Cumulative records allow consumers to skip intermediate resource deliveries. */
export function updatePageRegions(root: Element, previous: PageContent, next: PageContent): void {
  const before = previous.progress!, progress = next.progress!;
  if (progress.id !== before.id || progress.sequence <= before.sequence) throw new Error('auwla: stale server page progression');
  for (const region of progress.regions) {
    if (region.sequence <= before.sequence) continue;
    const marker = findMarker(root, region.id);
    let element = marker?.nextSibling;
    // A row or column straight in a `<table>` follows its marker inside the `<tbody>` or
    // `<colgroup>` the parser opened, which holds the rows after it too; one the program made has
    // `^` in its number (`server/src/view.ts`). As the stream's patch reads it (`swap`).
    if (element != null && !region.id.endsWith('^') && /^(tbody|colgroup)$/.test((element as Element).localName)) {
      element = element.firstChild;
    }
    // A later parent record may have removed/replaced this descendant.
    if (element == null || element.nodeType !== 1) continue;
    // The region's HTML is its marker and its element again, so a later record finds it too. An
    // svg element's comes inside an `<svg>`, so it parses as svg (`server/src/stream-regions.ts`,
    // `parsedInPlace`): its HTML starts with its number, so an element first is that wrapper.
    const template = root.ownerDocument.createElement('template');
    template.innerHTML = region.html;
    const first = template.content.firstChild!;
    marker!.remove();
    (element as Element).replaceWith(...(first.nodeType === 1 ? first : template.content).childNodes);
  }
  root.setAttribute('data-aw-page-sequence', String(progress.sequence));
}
