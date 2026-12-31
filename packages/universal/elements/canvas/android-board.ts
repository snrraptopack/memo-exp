/**
 * A canvas on Android, whose picture is on Android's side (`android/CanvasPicture.java`): it is told what is painted, by
 * lines of text, and forgets how the picture came to be, as a browser does.
 *
 *     the page                        Android
 *     AndroidBoard ── lines ──▶ the workshop ──▶ the picture by that name
 *     <auwla-canvas board="…"> ─────────────────▶ a view that shows it
 *
 * Lynx only lets a page call the methods of an element that is on it. A canvas often is not: one that makes a photo smaller,
 * or has a figure ready to be drawn many times. So every canvas is painted, read and measured by one element that nobody
 * sees, the workshop, and the canvas's own only shows the picture with its name, whenever it comes to the page.
 *
 * Until the page has been shown for the first time there is no workshop. What is painted before that waits for it.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { nativePage } from '../../lynx/tree/attached-page';
import { afterFlush } from '../../lynx/tree/flush';
import { base64ToBytes } from '../../lynx/web-platform/bytes';
import { lineOf, sizeLine } from './android-lines';
import type { Board } from './board';
import type { TextSize } from './context';
import type { Bitmap, Font, Paint } from './paint';
import { newName, type Source } from './pictures';
import { Sheet } from './sheet';
import { guessedSize } from './words';

// ---- The workshop --------------------------------------------------------------------------------

/** How long to go on asking for a workshop that does not answer, in milliseconds, and how often. */
const LONGEST_WAIT = 5000;
const NEXT_TRY = 16;

let workshop: ElementRef | undefined;

/** Put the workshop on the page, which is new. */
export function makeWorkshop(): void {
  const { element: page, pageId } = nativePage();
  workshop = __CreateElement('auwla-canvas', pageId);
  __SetInlineStyles(workshop, 'position: absolute; left: 0px; top: 0px; width: 1px; height: 1px; opacity: 0;');
  __AppendElement(page, workshop);
}

/** Have the workshop do something. It answers before this returns, or not at all where it is not on the screen yet. `onDone` is called as it answers. */
function askWorkshop(method: string, value: Record<string, unknown>, onDone?: () => void): Record<string, unknown> | undefined {
  if (workshop === undefined || isDestroyed()) {
    return undefined;
  }
  let answer: Record<string, unknown> | undefined;
  __InvokeUIMethod(workshop, method, value, ({ code, data }) => {
    if (code === 0) {
      answer = (data ?? {}) as Record<string, unknown>;
      onDone?.();
    }
  });
  return answer;
}

/** What waits for the workshop. */
let waiting: (() => void)[] = [];

function whenOpen(call: () => void): void {
  waiting.push(call);
  if (waiting.length > 1) {
    return;
  }
  const last = Date.now() + LONGEST_WAIT;
  const isOpen = () => {
    if (askWorkshop('auwlaDraw', { canvas: '', draw: '' }) === undefined) {
      return false;
    }
    const calls = waiting;
    waiting = [];
    calls.forEach((run) => run());
    return true;
  };
  const tryAgain = () => {
    if (waiting.length === 0 || isOpen()) {
      return;
    }
    if (isDestroyed() || Date.now() > last) {
      waiting = [];
    } else {
      setTimeout(tryAgain, NEXT_TRY);
    }
  };
  // Within the flush that brings it, so that the canvas shows with everything else. Lynx's very first one tells nobody.
  afterFlush(isOpen);
  setTimeout(tryAgain, NEXT_TRY);
}

// ---- What Android need not keep any more ---------------------------------------------------------

/** Each name that Android keeps a picture for, by who uses it. Without `WeakRef` it keeps them until the page goes. */
const users = new Map<string, WeakRef<object>>();
/** How many there may be before they are looked through, which is twice as many as were still used the last time. */
let mostUsers = 50;

function keepFor(user: object, name: string): void {
  if (typeof WeakRef !== 'function') {
    return;
  }
  users.set(name, new WeakRef(user));
  if (users.size > mostUsers) {
    mostUsers = Infinity;
    // What was painted with one of them has then been drawn.
    afterFlush(() => {
      forget([...users].filter(([, used]) => used.deref() === undefined).map(([unused]) => unused));
      mostUsers = Math.max(50, users.size * 2);
    });
  }
}

function forget(names: readonly string[]): void {
  names.forEach((name) => users.delete(name));
  if (names.length > 0) {
    askWorkshop('auwlaForget', { names });
  }
}

/** A picture on Android's side, by its name. The page has nothing else of it. */
class StoredBitmap implements Bitmap {
  readonly svg = '';
  readonly uses = [];
  readonly parts = 1;
  readonly pixels = undefined;

  constructor(readonly id: string, readonly width: number, readonly height: number) {
    keepFor(this, id);
  }
}

// ---- A canvas ------------------------------------------------------------------------------------

export class AndroidBoard implements Board {
  private readonly name = newName();
  readonly place = { name: this.name, stored: (name: string, width: number, height: number) => new StoredBitmap(name, width, height) };
  /** What the workshop has not been told: all there is since the canvas was given its size, or only what was painted since. */
  private news: Sheet | Paint[];

  constructor(element: ElementRef, private width: number, private height: number) {
    this.news = new Sheet(width, height);
    keepFor(this, this.name);
    __SetAttribute(element, 'board', this.name);
  }

  startAgain(width: number, height: number): void {
    [this.width, this.height] = [width, height];
    this.news = new Sheet(width, height);
  }

  paint(paint: Paint): void {
    if (this.news instanceof Sheet) {
      this.news.add(paint);
      return;
    }
    if (paint.kind === 'blank') {
      // Nobody will see what was painted before it.
      this.news = [];
    }
    this.news.push(paint);
  }

  show(): void {
    if ((this.news instanceof Sheet || this.news.length > 0) && this.ask('auwlaDraw') === undefined) {
      whenOpen(() => this.show());
    }
  }

  read(x: number, y: number, width: number, height: number): Uint8ClampedArray {
    const answer = this.ask('auwlaPixels', { x, y, width, height });
    return answer === undefined ? this.unshown.pixels().read(x, y, width, height) : new Uint8ClampedArray(base64ToBytes(String(answer.pixels)));
  }

  measure(text: string, font: Font): TextSize {
    const { size, weight, italic, families } = font;
    const answer = askWorkshop('auwlaMeasure', { text, size, weight, italic, families });
    return answer === undefined ? guessedSize(text, font) : answer as unknown as TextSize;
  }

  address(type: string, quality: number): string {
    const answer = this.ask('auwlaPicture', { type, quality });
    return answer === undefined ? this.unshown.address(type, quality) : String(answer.address);
  }

  picture(): Source {
    const id = newName();
    const { width, height } = this;
    if (this.ask('auwlaKeep', { id }) !== undefined) {
      return { bitmap: new StoredBitmap(id, width, height), pending: undefined };
    }
    // What is on it now, drawn once more as soon as that can be done.
    const draw = this.untold;
    let bitmap: Bitmap | undefined;
    const pending = new Promise<void>((resolve) => {
      whenOpen(() => {
        const canvas = newName();
        askWorkshop('auwlaKeep', { canvas, draw, id });
        bitmap = new StoredBitmap(id, width, height);
        forget([canvas]);
        resolve();
      });
    });
    return { get bitmap() { return bitmap; }, pending };
  }

  letGo({ bitmap }: Source): void {
    if (bitmap !== undefined) {
      // Not before what was painted with it has been drawn.
      afterFlush(() => forget([bitmap.id]));
    }
  }

  /** What can be read before there is a workshop: all but words. */
  private get unshown(): Sheet {
    return this.news instanceof Sheet ? this.news : new Sheet(this.width, this.height);
  }

  /** What the workshop has not been told, as lines. */
  private get untold(): string {
    const { news } = this;
    return (news instanceof Sheet ? [sizeLine(news.width, news.height), ...news.all.map(lineOf)] : news.map(lineOf)).join('\n');
  }

  /**
   * Ask the workshop for something. It draws first what it was not told yet, as an app may paint and read in one go.
   *
   * Lynx runs promises that are waiting before this returns, and one of them may paint on this same canvas, or ask about it.
   * So it is within the answer itself that this is no news any more: not before, as there may be no answer, and not after,
   * as there may be other news by then.
   */
  private ask(method: string, value: Record<string, unknown> = {}): Record<string, unknown> | undefined {
    return askWorkshop(method, { ...value, canvas: this.name, draw: this.untold }, () => { this.news = []; });
  }
}
