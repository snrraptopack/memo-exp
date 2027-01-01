/**
 * What the devtools application needs from the page it runs over, set by `startDevtools` before
 * it mounts (`index.ts`).
 */
import type { InspectedComponent, SiteNote, StateNote } from '@auwla/runtime/hot';

/** How the devtools find the component that made a node: the runtime's development records. */
export interface Inspector {
  componentAt(node: Node | null): InspectedComponent | null;
  /** The same, and also for a node that left the page. */
  makerOf(node: Node | null): InspectedComponent | null;
  inspectComponent(id: string): InspectedComponent | null;
  /** The sites noted inside `element`, leaving out other components' (development builds). */
  sitesWithin(element: Node): SiteNote[];
  /** Call `listener` after each update the page finishes; returns the way to stop. */
  onCommit(listener: () => void): () => void;
  /** Every site noted under `root`, whichever component made it (recording). */
  sitesUnder(root: Node): SiteNote[];
  /** The sites noted on `node` itself (recording: which element listens to an event). */
  sitesOn(node: Node): readonly SiteNote[];
  /** Call `listener` when a component's state changes: its id and the binding's name. */
  onWrite(listener: (id: string, name: string) => void): () => void;
  /** Call `listener` before an entity renders again. */
  onRender(listener: (id: string) => void): () => void;
  /** What a mounted component holds: its state, its derived values, what its data sources gave. */
  statesOf(id: string): readonly StateNote[];
  /** The ids of the mounted components. */
  mountedComponents(): string[];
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
