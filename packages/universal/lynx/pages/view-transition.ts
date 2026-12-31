/**
 * `document.startViewTransition`, by which `<Transition>` has one page give way to the next, in a browser and here
 * (`runtime/src/transition.ts`).
 *
 * A browser takes a picture of the old page, and has CSS move the two: `::view-transition-old(page)` and
 * `::view-transition-new(page)`. **Here the old page itself stays a little longer.** Its Lynx elements go into a box over the
 * place where it was, and that box and the new page get classes for the same rules (`src/css/css-transitions.ts`). Lynx plays
 * the animations these give. As they end, all is as if the old page had left at once.
 *
 *     what holds the region  →  the box with the old page (`Scene.old`)
 *                            →  the region, with the new page
 *
 * **The app knows nothing of the old page any more.** For the tree it has left: its state has ended or it rests
 * (`kept-pages.ts`), nothing in it listens, and `querySelector` does not find it. Only its elements are still in Lynx. So the
 * box is made of Lynx elements alone, and no node stands for it.
 *
 * **The box is out of the layout** (`position: absolute`, with a size in pixels), and as large as what was seen of the region.
 * So the new page is laid out as if it were alone, whatever happens to the animation.
 *
 * What changes in a region without a page that leaves, as the cards of a list do that is filtered
 * (`createTransition().run`), has a copy of the region as it was in that box.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { COVERS, PAGE_BACK, transitionClasses } from '../../src/shared/transition-classes';
import { hangAgainSoon } from '../layout/fixed';
import { mayBeLayer } from '../layout/piles';
import { animationsOver } from '../tree/animate';
import { overAll } from '../styles/over-all';
import { mayHaveBackground, oldLiesOver } from '../styles/style-notes';
import { flushPage, pageChanged, removeOnceEmptied, showWhatChanged } from '../tree/flush';
import { placeNow, type Place } from '../tree/measure';
import { namedForTransition } from '../tree/native-style';
import { keepLooksOf, startTransitionsBy, type NativeNode } from '../tree/native-tree';
import { computedStyle } from '../window/computed-style';
import { windowSize } from '../window/device';
import { pageDocument } from '../window/document';
import { afterMicrotasks } from '../web-platform/microtasks';
import { setMoving } from './still';

type Update = () => unknown;

/** An animation that never ends would leave the old page there. */
const AT_MOST = 5000;

/** How deep in a region the box is looked for that holds the page, and how many boxes are measured for it. */
const DEPTH = 3;
const MOST_MEASURED = 8;

/** What holds the pages of a region, or the copy of it. */
const PLAIN = 'margin: 0px; transform: none; animation: none; transition: none; opacity: 1; box-shadow: none; pointer-events: none;';

/** A region that has a `view-transition-name`, as it is before the change. */
interface Captured {
  readonly name: string;
  readonly node: NativeNode;
  readonly looks: readonly string[];
  readonly place: Place;
  /** What it stands in, from inside its edge. */
  readonly around: Corner;
  /** Where the boxes in it are that may hold the page. */
  readonly within: ReadonlyMap<NativeNode, Place>;
  /** What it looked like, where no page leaves it. */
  readonly copy: NativeNode | undefined;
  /** What is seen behind it, where one page is to hide the other. */
  readonly behind: Behind | undefined;
}

/** The nearest box around a region that has a background. */
interface Behind {
  readonly classes: string;
  readonly style: string;
  readonly place: Place;
}

interface Corner {
  readonly left: number;
  readonly top: number;
}

/** The two pages on their way. */
interface Scene {
  end(): void;
}

/** What goes on now. A page that comes meanwhile ends it. */
let shown: Scene | undefined;

/** What a browser gives for a transition. */
class PageTransition {
  /** What the rules may ask for (`:active-view-transition-type(back)`). */
  readonly types: Set<string>;
  private readonly settled = { ready: later(), finished: later(), updated: later() };
  readonly ready = this.settled.ready.promise;
  readonly finished = this.settled.finished.promise;
  readonly updateCallbackDone = this.settled.updated.promise;
  private isSkipped = false;
  private scene: Scene | undefined;

  constructor(update: Update, types: readonly string[], isPage: boolean) {
    this.types = new Set(types);
    // As in a browser, once the code that asked for it is done: what it has changed so far belongs to the old page.
    setTimeout(() => {
      void this.run(update, isPage);
    }, 0);
  }

  private async run(update: Update, isPage: boolean): Promise<void> {
    const { ready, finished, updated } = this.settled;
    if (isDestroyed()) {
      return;
    }
    endPageTransition();
    // Mostly the press has shown all there was, and a flush costs a layout even so.
    showWhatChanged();
    const stage = this.isSkipped ? undefined : new Stage(isPage);
    try {
      const answer = update();
      if (answer instanceof Promise) {
        await answer;
      }
      updated.resolve();
    } catch (error) {
      updated.reject(error);
      this.isSkipped = true;
    } finally {
      stage?.close();
    }
    if (stage !== undefined && !this.isSkipped && !isDestroyed()) {
      try {
        this.scene = stage.play([...this.types], finished.resolve);
      } catch (error) {
        // The new page is there all the same, and without the motion.
        console.error('auwla: this page could not move into its place.', error);
      }
    }
    // With what the effects of the page do.
    afterMicrotasks(() => {
      flushPage();
      ready.resolve();
      if (this.scene === undefined) {
        finished.resolve();
      }
    });
  }

  skipTransition(): void {
    this.isSkipped = true;
    this.scene?.end();
  }
}

/** A promise with how to settle it. */
function later(): { readonly promise: Promise<void>; readonly resolve: () => void; readonly reject: (error: unknown) => void } {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** What `document.startViewTransition` takes. */
export function startViewTransition(asked?: Update | { readonly update?: Update | null; readonly types?: readonly string[] | null } | null): PageTransition {
  const { update, types } = typeof asked === 'function' ? { update: asked, types: undefined } : asked ?? {};
  return new PageTransition(update ?? (() => {}), types ?? [], isPageComing);
}

/** Have the pages on their way be where they go, at once. Before anything puts one of them elsewhere. */
export function endPageTransition(): void {
  shown?.end();
}

/** What is on the page before the change, and what leaves with it. */
class Stage {
  private readonly captured: readonly Captured[];
  private readonly left = new Map<NativeNode, NativeNode[]>();
  private readonly scrolledTo = scrollY();
  private readonly window = windowSize();

  constructor(isPage: boolean) {
    this.captured = named().flatMap(({ node: region, name, looks }) => {
      const holder = region.outerElement === undefined || !region.isConnected ? undefined : holderOf(region);
      const place = holder === undefined ? undefined : placeNow(region.outerElement!);
      const around = holder === undefined ? undefined : placeNow(holder);
      if (place === undefined || around === undefined || place.width === 0 || place.height === 0) {
        return [];
      }
      return [{
        name, node: region, looks, place,
        around: { left: around.left + edgeOf(region.parentNode, 'left'), top: around.top + edgeOf(region.parentNode, 'top') },
        within: boxesIn(region),
        copy: isPage ? undefined : region.cloneNode(true),
        behind: looks.some((look) => COVERS.has(look)) ? behindOf(region) : undefined,
      }];
    });
    keepLooksOf((parent, node) => {
      if (!this.captured.some((one) => one.node === node || one.node.contains(parent) || node.contains(one.node))) {
        return false;
      }
      const same = this.left.get(parent);
      if (same === undefined) {
        this.left.set(parent, [node]);
      } else {
        same.push(node);
      }
      return true;
    });
  }

  /** Nothing more leaves. */
  close(): void {
    keepLooksOf(null);
  }

  /** Show the old pages over their places, and have both move. */
  play(types: readonly string[], finished: () => void): Scene | undefined {
    const moving: ElementRef[] = [];
    const undo: (() => void)[] = [];
    const now = new Map(named().map((one) => [one.name, one] as const));

    for (const one of this.captured) {
      const next = now.get(one.name);
      const region = next?.node;
      const looks = next?.looks ?? one.looks;
      const classes = { name: one.name, looks, types };
      const before = region?.isConnected === true ? region : undefined;
      const stands = before ?? (one.node.isConnected ? one.node : undefined);
      const holder = stands === undefined ? undefined : holderOf(stands);
      if (stands === undefined || holder === undefined) {
        // It went with what was around it, so there is nowhere to show it.
        continue;
      }
      const page = one.node.pageId!;
      const box = this.boxOf(one);
      if (box !== undefined) {
        const oldClasses = transitionClasses('old', classes);
        const old = this.oldPage(one, box, oldClasses);
        if (old === undefined) {
          continue;
        }
        const next = oldLiesOver(oldClasses) ? __NextElement(stands.outerElement!) as ElementRef | null | undefined : stands.outerElement;
        if (next === undefined || next === null) {
          __AppendElement(holder, old.element);
        } else {
          __InsertElementBefore(holder, old.element, next);
        }
        moving.push(old.element);
        undo.push(() => {
          old.empty();
          removeOnceEmptied(holder, old.element);
        });
        if (one.behind !== undefined) {
          const under = view(page, transitionClasses('new', classes), box.style);
          __AppendElement(under, coverOf(page, one.behind, box));
          __InsertElementBefore(holder, under, stands.outerElement!);
          moving.push(under);
          undo.push(() => __RemoveElement(holder, under));
        }
      }
    }

    // Those that were there, and those that came with the change.
    for (const [name, { node: region, looks }] of now) {
      const element = region.isConnected ? region.outerElement : undefined;
      if (element === undefined) {
        continue;
      }
      mayBeLayer(region);
      __SetClasses(element, `${region.shownClasses} ${transitionClasses('new', { name, looks, types })}`);
      moving.push(element);
      undo.push(() => {
        // It may have another element since, as one that begins to scroll has.
        if (region.outerElement === element) {
          __SetClasses(element, region.shownClasses);
        }
        hangAgainSoon(region);
      });
    }
    pageChanged();
    return moving.length === 0 ? undefined : runScene(moving, undo, finished);
  }

  /** What was seen of the region, from inside the edge of what it stands in. Undefined where nothing of it was. */
  private boxOf({ place, around }: Captured): Box | undefined {
    const top = Math.max(place.top, 0);
    const height = Math.min(place.top + place.height, this.window.height) - top;
    if (height <= 0) {
      return undefined;
    }
    // The page may be scrolled elsewhere now, and the old one stays where it was on the screen.
    const down = scrollY() - this.scrolledTo;
    return {
      left: place.left,
      top,
      style: `position: absolute; left: ${place.left - around.left}px; top: ${top - around.top + down}px; width: ${place.width}px; height: ${height}px; overflow: hidden; pointer-events: none;`,
    };
  }

  /** The box with the old page in it. */
  private oldPage(one: Captured, box: Box, classes: string): { readonly element: ElementRef; readonly empty: () => void } | undefined {
    const page = one.node.pageId!;
    const element = view(page, classes, box.style);
    // Before the region, unless it lies over the new page (`play`).
    const isBefore = !oldLiesOver(classes);
    if (one.behind !== undefined) {
      __AppendElement(element, coverOf(page, one.behind, box));
    }
    const at = (place: Place) => overAll(`position: absolute; left: ${place.left - box.left}px; top: ${place.top - box.top}px; right: auto; bottom: auto; `
      + `width: ${place.width}px; height: ${place.height}px; min-width: 0px; min-height: 0px; max-width: none; max-height: none; ${PLAIN}`);

    const ownParent = [...this.left].find(([, nodes]) => nodes.includes(one.node));
    if (ownParent !== undefined || one.copy !== undefined) {
      // The region itself has left, or a copy of it stands for what it was.
      const whole = ownParent === undefined ? one.copy! : one.node;
      const outer = whole.outerElement!;
      const holder = view(page, '', at(one.place));
      whole.showApart(holder, isBefore);
      __AddInlineStyle(outer, 'margin', '0px');
      __AddInlineStyle(outer, 'width', `${one.place.width}px`);
      __AddInlineStyle(outer, 'height', `${one.place.height}px`);
      __AppendElement(element, holder);
      return { element, empty: () => whole.hideApart(holder) };
    }

    // The page is what left one box in the region, and the largest of such.
    let gone: readonly [NativeNode, readonly NativeNode[]] | undefined;
    let largest = 0;
    for (const [parent, nodes] of this.left) {
      const size = one.node.contains(parent) ? sizeOf(nodes) : 0;
      if (size > largest) {
        gone = [parent, nodes];
        largest = size;
      }
    }
    if (gone === undefined) {
      return undefined;
    }
    const [parent, nodes] = gone;
    const holder = view(page, parent.shownClasses, `${parent.getAttribute('style') ?? ''}; ${at(one.within.get(parent) ?? one.place)}`);
    nodes.forEach((node) => node.showApart(holder, isBefore));
    __AppendElement(element, holder);
    return { element, empty: () => nodes.forEach((node) => node.hideApart(holder)) };
  }
}

/** The part of the page that an old page is seen in. */
interface Box extends Corner {
  readonly style: string;
}

/** Whether the change that comes is one from page to page, so that what is to be seen of the old one leaves whole. */
let isPageComing = false;

/** Run `start`, which starts the transition of a page. */
export function asPageChange<T>(start: () => T): T {
  isPageComing = true;
  try {
    return start();
  } finally {
    isPageComing = false;
  }
}

function runScene(elements: readonly ElementRef[], undo: readonly (() => void)[], finished: () => void): Scene {
  let isOver = false;
  const scene: Scene = {
    end() {
      if (isOver) {
        return;
      }
      isOver = true;
      clearTimeout(limit);
      if (shown === scene) {
        shown = undefined;
      }
      if (!isDestroyed()) {
        undo.forEach((step) => step());
        pageChanged();
      }
      setMoving(false);
      finished();
    },
  };
  shown = scene;
  setMoving(true);
  const limit = setTimeout(() => scene.end(), AT_MOST);
  void Promise.all(elements.map(animationsOver)).then(() => scene.end());
  return scene;
}

// ---- What there is on the page -------------------------------------------------------------------

function named(): { readonly node: NativeNode; readonly name: string; readonly looks: readonly string[] }[] {
  return namedForTransition().map(({ node, name, look }) => ({ node: node as NativeNode, name, looks: look.split(/\s+/).filter((word) => word !== '') }));
}

/** The Lynx element that the one of `region` is in. */
function holderOf(region: NativeNode): ElementRef | undefined {
  const holder = __GetParent(region.outerElement!) as ElementRef | null | undefined;
  return holder ?? undefined;
}

/** Where the boxes in `region` are, from the outermost in, as far as one of them may hold the page. */
function boxesIn(region: NativeNode): ReadonlyMap<NativeNode, Place> {
  const places = new Map<NativeNode, Place>();
  let level: readonly NativeNode[] = [region];
  for (let depth = 0; depth < DEPTH && level.length > 0 && places.size < MOST_MEASURED; depth += 1) {
    for (const node of level.slice(0, MOST_MEASURED - places.size)) {
      const element = node.flow?.inner ?? node.element;
      const place = element === undefined ? undefined : placeNow(element);
      if (place !== undefined) {
        places.set(node, place);
      }
    }
    level = level.flatMap((node) => node.childNodes.filter((child) => child.flow !== undefined && child.childNodes.length > 0));
  }
  return places;
}

/** How wide the edge of `node` is. What is in it counts from inside that. */
function edgeOf(node: NativeNode | null, side: 'left' | 'top'): number {
  return node === null || node.isPage ? 0 : Number.parseFloat(computedStyle(node, `border-${side}-width`)) || 0;
}

/** The background that is seen behind `region`: of the nearest box around it that has one, or of the page. */
function behindOf(region: NativeNode): Behind | undefined {
  for (let around = region.parentNode; around !== null; around = around.parentNode) {
    if (around.element === undefined) {
      return undefined;
    }
    if (around.isPage) {
      return { classes: PAGE_BACK, style: '', place: { left: 0, top: 0, ...windowSize() } };
    }
    const style = around.getAttribute('style') ?? '';
    if (mayHaveBackground(around.shownClasses) || /\bbackground(?:-color|-image)?\s*:/.test(style)) {
      const place = placeNow(around.element);
      return place === undefined ? undefined : { classes: around.shownClasses, style, place };
    }
  }
  return undefined;
}

/** How many nodes these hold. */
function sizeOf(nodes: readonly NativeNode[]): number {
  return nodes.reduce((sum, node) => sum + 1 + sizeOf(node.childNodes), 0);
}

function scrollY(): number {
  return (globalThis as { readonly scrollY?: number }).scrollY ?? 0;
}

// ---- Boxes of Lynx's alone -----------------------------------------------------------------------

function view(page: number, classes: string, style: string): ElementRef {
  const element = __CreateView(page);
  __SetClasses(element, classes);
  __SetInlineStyles(element, style);
  return element;
}

/** The background behind the region, as it lies there, for one page to hide the other with. */
function coverOf(page: number, { classes, style, place }: Behind, box: Corner): ElementRef {
  const at = `position: absolute; left: ${place.left - box.left}px; top: ${place.top - box.top}px; right: auto; bottom: auto; `
    + `width: ${place.width}px; height: ${place.height}px; min-width: 0px; min-height: 0px; max-width: none; max-height: none; border-radius: 0px; ${PLAIN}`;
  return view(page, classes, `${style}; ${overAll(at)}`);
}

startTransitionsBy(startViewTransition as (asked?: unknown) => unknown);
Object.assign(pageDocument, { startViewTransition });
