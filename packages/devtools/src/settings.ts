/**
 * What the devtools application needs from the page it runs over, set by `startDevtools` before
 * it mounts (`index.ts`).
 */
import type { InspectedComponent } from '@auwla/runtime/hot';

/** How the devtools find the component that made a node: the runtime's development records. */
export interface Inspector {
  componentAt(node: Node | null): InspectedComponent | null;
  inspectComponent(id: string): InspectedComponent | null;
}

export interface Settings {
  /** The page's document. */
  document: Document;
  /** The element the devtools live in; events inside it are the devtools' own. */
  host: Element;
  inspector: Inspector;
}

export const settings: Settings = {
  document: undefined as unknown as Document,
  host: undefined as unknown as Element,
  inspector: undefined as unknown as Inspector,
};
