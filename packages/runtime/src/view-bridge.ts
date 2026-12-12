/**
 * The server's side of the runtime's own programs (`components.ts`, `transition.ts`, `head.ts`),
 * which ship to browsers too. The server entry installs it (`server.ts`, from `view.ts`), so a
 * browser bundle carries one call for each, not the views, regions and templates behind it.
 * Only a server's document renders views (`rendersViews`), and only the server entry makes one.
 */
import type { RenderOwner } from './render-value';
import type { HeldContent, HeldElement, HeldHead } from './view';

export interface ServerViews {
  /** `viewElement`. */
  element(tag: string, namespace: 'html' | 'svg', owner: RenderOwner): HeldElement;
  /** `viewContent`. */
  content(owner: RenderOwner): HeldContent;
  /** `viewHead`. */
  head(owner: RenderOwner): HeldHead;
}

let installed: ServerViews | undefined;

export function installServerViews(views: ServerViews): void {
  installed = views;
}

/** The server's side, which its entry installed before any server document existed. */
export function serverViews(): ServerViews {
  return installed!;
}
