/**
 * Where a scroller is to the app, from the moment that it sends it to a place.
 *
 * In a browser `list.scrollTop = 500` is done as it is said. The next line reads 500, `list.scrollTop += 10` twice goes 20
 * further, and `getBoundingClientRect()` gives where all is by then. Lynx goes there after the coming flush, and tells of it
 * in a `scroll` event that comes later still. So until the two agree, the app reads where it is going.
 *
 * It ends as Lynx says that it is there, or stands somewhere else: where it could not go so far, or the person moved it on.
 * A smooth scroll has none. A browser too says where one is on its way.
 */

/** How far off, in pixels, is still the same place. The content of a scroller with an edge begins below that. */
const NEAR = 4;

/** How long Lynx has for its `scroll` event, in milliseconds. It sends none where it did not move. */
const PATIENCE = 100;

/** Those that Lynx has not reached. There is mostly none. */
const underway = new Set<Destination>();

/** Whether any scroller has still to get where the app has sent it. */
export function anyUnderway(): boolean {
  return underway.size > 0;
}

export class Destination {
  private place: (() => number | undefined) | undefined;
  /** Whether Lynx has been asked: what it said before that is of the place it came from. */
  private isAsked = false;

  /** `drawn` gives how far it is scrolled on the screen, and `told` how far by the last `scroll` event. */
  constructor(private readonly drawn: () => number, private readonly told: () => number = drawn) {}

  /** It is sent to a `place`, which is worked out as it is asked for. Undefined as long as nobody knows how far it can go. */
  start(place: () => number | undefined): void {
    this.place = place;
    this.isAsked = false;
    underway.add(this);
  }

  /** Lynx is asked for it. */
  asked(): void {
    const { place } = this;
    this.isAsked = true;
    setTimeout(() => {
      if (this.place !== place) {
        return;
      }
      const { at } = this;
      // It stood there already, or went somewhere else, or nobody knows. If it is there and has not said so, that is to come.
      if (at === undefined || Math.abs(this.told() - at) < 1 || !this.isAt(this.drawn())) {
        this.end();
      }
    }, PATIENCE);
  }

  /** Lynx says that it is scrolled this far. */
  heard(at: number): void {
    if (this.isAsked && (Math.abs(at - (this.place?.() ?? at)) < 1 || !this.isAt(this.drawn()))) {
      this.end();
    }
  }

  end(): void {
    this.place = undefined;
    this.isAsked = false;
    underway.delete(this);
  }

  /** End it if Lynx was never asked, as for a list that left the page before. */
  endUnasked(): void {
    if (!this.isAsked) {
      this.end();
    }
  }

  /** Where it is going. Undefined where it is not on its way, or where that is not known. */
  get at(): number | undefined {
    return this.place?.();
  }

  /** How far it has still to go on the screen. */
  get left(): number {
    const { at } = this;
    return at === undefined ? 0 : at - this.drawn();
  }

  private isAt(at: number): boolean {
    return Math.abs(at - (this.at ?? at)) <= NEAR;
  }
}

/** The page's own, which `layout/page-scroll.ts` gives as it puts its scroller there. */
let ofPage: Destination | undefined;

export function setPageDestination(destination: Destination): void {
  ofPage?.end();
  ofPage = destination;
}

/** How far the page itself has still to go. */
export function pageLeftToGo(): number {
  return ofPage?.left ?? 0;
}
