/**
 * Giving an `<svg>` of Lynx its drawing again and again, as a `<canvas>` on the desktop does with each paint.
 *
 * **Lynx's desktop shows nothing where a large drawing changes, for a moment.** It lets go of the picture that it has as it
 * is given another text (`SVGImageView::SetContent`), and draws the new one beside its work on the frame. A small one is
 * there in time. A large one often is not, and that frame is drawn without it: someone who painted fast saw an empty
 * canvas flash between the strokes (Lynxtron 0.0.34, a canvas as wide as 840 of the page's pixels).
 *
 * So a large one is drawn beside the page first, by an `<svg>` that nobody sees, and the one on the page is given the text
 * once that one has its picture (`load`). Lynx keeps one picture for all that have the same text, so it is there at once.
 * What was shown stays until then, and of what comes meanwhile only the last is drawn next.
 *
 * **Such a drawing is made by the graphics card**, where Lynx takes the processor for one of plain shapes: in a large
 * window that gave 4 to 7 drawings in a second, and this gives 9 to 14. The card's edges are a little coarser, so once nothing new
 * has come for a moment, it is drawn finely.
 *
 * On a phone Lynx draws within the frame, and none of this is needed.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { isAndroid, pixelRatio } from '../../lynx/platform';
import { nativePage } from '../../lynx/tree/attached-page';
import { pageChanged, showWhatChanged } from '../../lynx/tree/flush';
import { listen, silence } from '../../lynx/tree/listeners';
import { placeNow } from '../../lynx/tree/measure';

/** From how many of the screen's pixels on a drawing may come too late for its frame. None of 600,000 did, on one PC. */
const LARGE = 90_000;

/** How long to wait for a picture, in milliseconds: a window that is not on the screen draws none. */
const LONGEST_WAIT = 1000;

/** How long nothing new has come when a drawing is made finely, and when the `<svg>` beside the page is let go. */
const UNTIL_FINE = 250;
const UNTIL_LET_GO = 2000;

/** A group that lets something through is a layer of its own, which only the card can make. This one is empty. */
const FOR_THE_CARD = '<g opacity="0.5"></g></svg>';

/** What the card draws in any case. */
const IS_THE_CARDS = /<image\b|<mask\b/;

interface Wanted {
  readonly text: string;
  /** Whether it is no less fine when the card draws it. */
  readonly isAlwaysFine: boolean;
}

/** A size in the page's pixels. */
interface Room {
  readonly width: number;
  readonly height: number;
}

declare function __GetComputedStyleByKey(element: ElementRef, name: string): unknown;

/** What an `<svg>` of Lynx shows. */
export class ShownDrawing {
  /** The text that was asked for last, which is on its way or there. */
  private asked: string | undefined;
  /** The text that the element has. */
  private shown: string | undefined;
  private drawer: Drawer | undefined;
  /** What the drawer is at, and whether it is only the finer one of what is shown. */
  private isDrawing = false;
  private isRefining = false;
  /** What came meanwhile. */
  private next: Wanted | undefined;
  private rest: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly element: ElementRef) {}

  /** Show this from now on. Only as the page is about to be flushed. */
  show(text: string, isAlwaysFine = false): void {
    // As with an icon on a page that got another theme, but no other colors for it.
    if (text !== this.asked) {
      this.asked = text;
      this.start({ text, isAlwaysFine });
    }
  }

  private start(wanted: Wanted): void {
    const { text, isAlwaysFine } = wanted;
    clearTimeout(this.rest);
    if (this.isDrawing && !this.isRefining) {
      this.next = wanted;
      return;
    }
    // The first one has nothing to stay for.
    const room = isAndroid() || this.shown === undefined ? undefined : roomIn(this.element);
    if (room === undefined) {
      this.letGo();
      this.put(text);
      return;
    }
    const quick = IS_THE_CARDS.test(text) ? text : text.replace(/<\/svg>\s*$/, FOR_THE_CARD);
    this.draw(quick, room, () => this.afterwards(quick === text || isAlwaysFine ? undefined : text));
  }

  /** Have it drawn beside the page, and show it then. */
  private draw(text: string, room: Room, then: () => void, isRefining = false): void {
    this.isDrawing = true;
    this.isRefining = isRefining;
    this.drawer ??= new Drawer();
    this.drawer.draw(text, room, () => {
      this.isDrawing = false;
      this.put(text);
      const { next } = this;
      this.next = undefined;
      if (next === undefined) {
        then();
      } else {
        this.start(next);
      }
    });
  }

  /** Nothing else is to be shown now. `fine` is the text to draw finely, if nothing comes for a while. */
  private afterwards(fine: string | undefined): void {
    this.rest = setTimeout(() => {
      const room = fine === undefined || isDestroyed() ? undefined : roomIn(this.element);
      if (fine === undefined || room === undefined) {
        this.letGo();
        return;
      }
      this.draw(fine, room, () => this.afterwards(undefined), true);
      showWhatChanged();
    }, fine === undefined ? UNTIL_LET_GO : UNTIL_FINE);
  }

  private put(text: string): void {
    this.shown = text;
    __SetAttribute(this.element, 'content', text);
  }

  private letGo(): void {
    this.drawer?.letGo();
    this.drawer = undefined;
    this.isDrawing = false;
  }
}

/** An `<svg>` beside the page, which draws for one that is on it. */
class Drawer {
  private readonly page = nativePage();
  private readonly element: ElementRef;
  private text: string | undefined;
  private room = '';
  private then: (() => void) | undefined;
  private wait: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.element = __CreateElement('svg', this.page.pageId);
    // Before it is on the page, or Lynx tells nothing. It may tell in the middle of a flush, so nothing is changed there.
    // Nor is the next frame waited for: that would be one more until someone sees what they painted.
    listen(this.element, 'load', () => setTimeout(this.done, 0));
    __AppendElement(this.page.element, this.element);
  }

  /** Draw this as large as `room`, and call `then` once it is done. What it was at before is left. */
  draw(text: string, { width, height }: Room, then: () => void): void {
    const room = `width: ${width}px; height: ${height}px;`;
    const isThere = text === this.text && room === this.room && this.then === undefined;
    this.then = then;
    clearTimeout(this.wait);
    if (isThere) {
      this.wait = setTimeout(this.done, 0);
      return;
    }
    if (room !== this.room) {
      this.room = room;
      __SetInlineStyles(this.element, `position: absolute; left: -10000px; top: 0px; ${room}`);
    }
    if (text !== this.text) {
      this.text = text;
      __SetAttribute(this.element, 'content', text);
    }
    pageChanged();
    this.wait = setTimeout(this.done, LONGEST_WAIT);
  }

  private readonly done = (): void => {
    const { then } = this;
    this.then = undefined;
    clearTimeout(this.wait);
    if (then !== undefined && !isDestroyed()) {
      then();
      pageChanged();
      showWhatChanged();
    }
  };

  letGo(): void {
    this.then = undefined;
    clearTimeout(this.wait);
    if (!isDestroyed()) {
      silence(this.element);
      __RemoveElement(this.page.element, this.element);
      pageChanged();
    }
  }
}

/** The sides of an element that its drawing does not reach. */
const BESIDE = { width: ['left', 'right'], height: ['top', 'bottom'] } as const;

/** How large the drawing in `element` is, so that another gets the very same pixels. Undefined for a small one. */
function roomIn(element: ElementRef): Room | undefined {
  const box = placeNow(element);
  const ratio = pixelRatio();
  if (box === undefined || box.width * box.height * ratio * ratio < LARGE) {
    return undefined;
  }
  const inside = (side: 'width' | 'height') => {
    const beside = BESIDE[side].flatMap((edge) => [`padding-${edge}`, `border-${edge}-width`]);
    const size = beside.reduce((left, name) => left - (Number.parseFloat(String(__GetComputedStyleByKey(element, name))) || 0), box[side]);
    // Lynx leaves out a part of a pixel, and would take 299.99 for 299.
    return (Math.round(size * ratio) + 0.1) / ratio;
  };
  return { width: inside('width'), height: inside('height') };
}
