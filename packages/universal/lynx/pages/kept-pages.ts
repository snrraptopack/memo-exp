/**
 * Pages that are left and not ended, so that returning to one shows it as it was, at once.
 *
 * In a browser a page that is left ends, and going back builds it again. Building a page is most of what
 * moving around an app costs on a phone, as Lynx has no compiler for JavaScript on its main thread. So here
 * a page may stay behind the one shown, as in a phone's own apps:
 *
 * - **A page that another was opened from** stays until the person goes back to it.
 * - **A tab**, a page opened by a link in a `<nav>`, stays for the next press on its tab.
 *
 * A page left by going back has nothing leading to it any more, and ends as it always did. A link that opens a page
 * a second time opens a new one, with its forms empty and at its top.
 *
 * **The router does nothing for this.** It says which page to show, as in a browser. The slot that shows the page
 * asks here as one gives way to the next (`runtime/src/page-keeper.ts`).
 *
 * **A page behind another rests.** What it shows is not worked out again, so an address that changes or an answer
 * from the server costs nothing until it is seen. Its effects are cleaned up, and run again as it returns: a timer,
 * a listener or a camera must not go on behind another page. Its state stays, and so do its data's connections, so
 * it returns with what is new.
 *
 * **Its styles may be old ones as it returns**, as Lynx knows nothing of it meanwhile: the person may have changed the
 * theme. So each swap begins with a look at what is around the pages (`beforeSwap`), and one that rests among other
 * things than it was left in loses its styles, unseen, and gets them anew as it returns.
 */
import { routeRegion } from '@auwla/router/internal';
import {
  getActiveApplicationRuntime,
  getActiveEnvironment,
  getEntity,
  installPageKeeper,
  invalidateEntity,
  registerEntity,
  runWithApplicationRuntime,
  setHeadAside,
  unregisterSubtree,
  type ApplicationRuntime,
  type CapturedRender,
  type Entity,
  type PageKeeper,
  type RenderEntry,
  type RenderOwner,
} from '@auwla/runtime/client';
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { beforeFlush, flushPage, showWhatChanged } from '../tree/flush';
import type { NativeNode } from '../tree/native-tree';
import type { Direction } from './page-motion';
import { surroundingsOf } from '../styles/surroundings';

/** The most pages that rest behind the one shown. The one left the longest ago ends first. */
const MOST = 5;

/** The way from one page to the next, asked while the app swaps them. */
export interface Going {
  /** The history's entry of the page that is left, and of the one that comes. */
  readonly from: string;
  readonly to: () => string;
  readonly direction: () => Direction;
  /** Whether a tab leads there. */
  readonly byTab: boolean;
}

/** The runtime's own types name a browser's nodes. Here they are native ones, as everywhere on this page. */
type RuntimeNode = RenderEntry['nodes'][number];
/** The text that ends the slot or list something is shown in. */
type Place = Parameters<PageKeeper['end']>[0];

/** One route's part of the app, as it is mounted. The runtime has it in place of the component's own entry. */
class PageEntry implements RenderEntry {
  /** The history's entry it was last left at. */
  visit = '';
  /** Its nodes while it rests. They need a parent, as what is in the page may still move them. */
  holder: NativeNode | undefined;
  wake: (() => void) | undefined;
  /** What was around it when Lynx last knew of it (`surroundingsOf`). */
  surroundings = '';
  /** Whether its elements have no styles now, and get them as it returns. */
  isUndressed = false;
  nodes: readonly RuntimeNode[];

  constructor(
    private readonly entry: RenderEntry,
    /** The entity that all in the page belongs to. */
    readonly id: string,
    readonly routeId: string,
    /** The path it shows, `/store/kanso`, which tells it from the same route with another parameter. */
    readonly path: string,
    readonly program: CapturedRender['program'],
    readonly place: Place,
    private readonly onEnd: (page: PageEntry) => void,
  ) {
    this.nodes = entry.nodes;
  }

  update(values: readonly unknown[]): void {
    this.entry.update(values);
  }

  dispose(): void {
    this.entry.dispose();
    unregisterSubtree(this.id);
    this.onEnd(this);
  }
}

export class KeptPages {
  /** The pages that rest. The one left last is at the end. */
  private pages: PageEntry[] = [];
  /** The pages that show: one, or one in another. Those in a page that rests are here too. */
  private readonly shown = new Set<PageEntry>();
  private going: Going | undefined;
  /** The pages that tabs lead to, by route and path. */
  private readonly tabs = new Set<string>();
  /** Numbers the entities of the pages. */
  private made = 0;

  /** `routeIds` gives the routes the address leads to now, from the outermost in. */
  constructor(private readonly app: ApplicationRuntime, private readonly routeIds: () => readonly string[]) {
    const isSwapping = () => this.going !== undefined;
    installPageKeeper({
      get swapping() {
        return isSwapping();
      },
      mount: (shown, owner, place) => this.mount(shown, owner, place),
      keep: (entry, nodes) => entry instanceof PageEntry && this.keep(entry, nodes as unknown as readonly NativeNode[]),
      end: (place) => this.endWhere((page) => page.place === place),
    });
  }

  /**
   * One page is about to give way to another. Notes what is around those that show, and takes the styles off those that
   * rest and were left among other things. They must be off for a flush, or Lynx keeps what the old ones gave. So this
   * comes before the swap: a flush within it would come in the middle of an update.
   */
  beforeSwap(): void {
    if (isDestroyed()) {
      return;
    }
    // What changed just now, such as the theme, reaches the page that shows before it leaves.
    showWhatChanged();
    const stale = this.pages.filter((page) => !page.isUndressed && this.surroundingsOf(page) !== page.surroundings);
    for (const page of this.shown) {
      page.surroundings = this.surroundingsOf(page);
    }
    if (stale.length === 0) {
      return;
    }
    for (const page of stale) {
      page.isUndressed = true;
      page.holder!.undress();
    }
    flushPage();
  }

  private surroundingsOf({ place }: PageEntry): string {
    // A page may rest in one that rests.
    return surroundingsOf(nodeOf(place).parentNode, (top) => {
      const around = this.pages.find(({ holder }) => holder === top);
      return around === undefined ? null : nodeOf(around.place).parentNode;
    });
  }

  /** Run `swap`, which publishes the next page. Only what leaves during it is kept. */
  during<T>(going: Going, swap: () => T): T {
    this.going = going;
    if (going.byTab) {
      // The page that a tab leads away from is a tab too, or a page opened from one.
      this.noteTabs();
    }
    try {
      const swapped = swap();
      if (going.byTab) {
        this.noteTabs();
      }
      return swapped;
    } finally {
      this.going = undefined;
    }
  }

  /** End every page that rests: someone signed in or out, and the next person must not see them. */
  endAll(): void {
    this.endWhere(() => true);
  }

  close(): void {
    installPageKeeper(null);
    this.endAll();
  }

  private noteTabs(): void {
    for (const id of this.routeIds()) {
      this.tabs.add(nameOf(id, pathOf(id)));
    }
  }

  private mount(shown: CapturedRender, owner: RenderOwner, place: Place): RenderEntry {
    const routeId = this.routeOf(shown.key);
    const path = routeId === undefined ? undefined : pathOf(routeId);
    if (routeId === undefined || path === undefined) {
      return shown.program.mount(shown.values, owner);
    }

    const kept = this.find(shown.program, place, path);
    if (kept !== undefined) {
      this.wake(kept);
      kept.update(shown.values);
      return kept;
    }

    // An entity of its own around the page. A component without state has none, and what is in it would belong to the
    // component around the routes, where nothing tells it from the rest.
    const id = `${owner.id}/page${this.made++}`;
    const entity: Entity = { id, parent: owner.entity?.id ?? null, render() {} };
    registerEntity(entity);
    const content = shown.program.mount(shown.values, { ...owner, id, entity });
    const page = new PageEntry(content, id, routeId, path, shown.program, place, (ended) => this.shown.delete(ended));
    this.shown.add(page);
    return page;
  }

  /** The page that rests and is the one to show: only for a step back and for a tab, as a link opens a new one. */
  private find(program: CapturedRender['program'], place: Place, path: string): PageEntry | undefined {
    if (this.going === undefined || (this.going.direction() !== 'back' && !this.going.byTab)) {
      return undefined;
    }
    const fitting = this.pages.filter((page) => page.place === place && page.program === program && page.path === path);
    const visit = this.going.to();
    return fitting.find((page) => page.visit === visit) ?? fitting.at(-1);
  }

  private wake(page: PageEntry): void {
    this.pages.splice(this.pages.indexOf(page), 1);
    // The runtime moves them from the fragment to the page.
    page.nodes = [...page.holder!.childNodes] as unknown as RuntimeNode[];
    if (page.isUndressed) {
      this.dress(page);
    } else if (page.holder!.isInheritedStale) {
      const nodes = [...page.holder!.childNodes];
      // Once it is back on the page, where Lynx hears of it.
      beforeFlush(() => nodes.forEach((node) => node.renewInherited('all in it')));
    }
    page.holder = undefined;
    this.shown.add(page);
    page.wake!();
    page.wake = undefined;
  }

  /** Give a page that returns its styles, once it is where it belongs: what it stands in counts for them. */
  private dress(page: PageEntry): void {
    const nodes = [...page.holder!.childNodes];
    const within = [...this.shown].filter(({ place }) => page.holder!.contains(nodeOf(place)));
    page.isUndressed = false;
    beforeFlush(() => {
      if (isDestroyed()) {
        return;
      }
      nodes.forEach((node) => node.restyle());
      // A page in this one may have given way to another as this one came back, and has no styles yet.
      for (const inner of within) {
        inner.isUndressed = inner.holder !== undefined;
      }
    });
  }

  private keep(page: PageEntry, nodes: readonly NativeNode[]): boolean {
    if (this.going === undefined) {
      return false;
    }
    if (pathOf(page.routeId) === page.path) {
      // The same page, built anew, as `reloadData` has it. What rests may hold what was just thrown away.
      this.endAll();
      return false;
    }
    if (this.going.direction() !== 'forward' && !this.tabs.has(nameOf(page.routeId, page.path))) {
      return false;
    }

    page.wake = putToRest(page.id);
    page.visit = this.going.from;
    page.holder = getActiveEnvironment().document.createDocumentFragment() as unknown as NativeNode;
    for (const node of nodes) {
      node.parentNode!.setAside(node);
      page.holder.appendChild(node);
    }
    this.pages.push(page);
    this.shown.delete(page);
    if (this.pages.length > MOST) {
      this.end(this.pages.shift()!);
    }
    return true;
  }

  private endWhere(applies: (page: PageEntry) => boolean): void {
    const ending = this.pages.filter(applies);
    if (ending.length > 0) {
      this.pages = this.pages.filter((page) => !ending.includes(page));
      ending.forEach((page) => this.end(page));
    }
  }

  private end(page: PageEntry): void {
    runWithApplicationRuntime(this.app, () => {
      page.dispose();
      page.holder?.replaceChildren();
    });
  }

  /**
   * The route that a component with this key shows, if any. Its key is the route's identity, or the route's id where a
   * `<ScrollRestoration>` stands around the routes (`compiler/src/features/routes/lower.ts`).
   */
  private routeOf(key: unknown): string | undefined {
    return typeof key !== 'string' ? undefined : this.routeIds().find((id) => id === key || routeRegion(id) === key);
  }
}

/** The path that the route `id` shows now, from its identity (`router/src/region-identity.ts`): `["App#Store", "/store/oka"]`. */
function pathOf(id: string): string | undefined {
  const identity = routeRegion(id);
  return identity === null ? undefined : (JSON.parse(identity) as [string, string])[1];
}

/** `place` as what it is here. */
function nodeOf(place: Place): NativeNode {
  return place as unknown as NativeNode;
}

function nameOf(routeId: string, path: string | undefined): string {
  return `${routeId} ${path}`;
}

/**
 * Have the entity `id`, and all that belongs to it, rest. Gives how to wake it: what was to be worked out meanwhile
 * is worked out then, once, and its effects run again.
 */
function putToRest(id: string): () => void {
  const { registry } = getActiveApplicationRuntime().state;
  const resting = new Map<Entity, Entity['render']>();
  const missed = new Set<Entity>();

  function rest(entity: Entity | undefined): void {
    if (entity === undefined) {
      return;
    }
    // From the inside out, as a page that ends cleans up.
    entity.children?.forEach((child) => rest(registry.get(child)));
    resting.set(entity, entity.render);
    entity.render = () => {
      missed.add(entity);
    };
    if (entity.phase === 'effect') {
      entity.rest?.();
      missed.add(entity);
    }
  }
  rest(getEntity(id));
  // Its title and its menus are not those of the page shown.
  const bringHeadBack = setHeadAside((entity) => resting.has(entity));

  return () => {
    resting.forEach((render, entity) => {
      entity.render = render;
    });
    bringHeadBack();
    missed.forEach((entity) => {
      if (getEntity(entity.id) === entity) {
        invalidateEntity(entity.id);
      }
    });
  };
}
