/**
 * `scroll-snap-type`: a box that comes to rest at something in it, as a row of photos does at each photo.
 *
 * Lynx has this only for what stands straight in its scroll view, and there an HTML box has one box with all the others in it
 * (`flow.ts`). So the page does it. As the finger lets go, the box would glide on for a while. The page works out where that
 * would end, and has it glide to the nearest place to rest instead. Whatever else moves the box, a wheel or the app itself, it
 * goes to the nearest place once it stands still.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { alignedAs, snapsAs, type Axis } from '../../src/shared/scrolled-styles';
import { withSumsWorkedOut } from '../../src/shared/sums';
import { hintsOf, valueAt } from '../styles/style-notes';
import { afterDrawing } from '../tree/after-drawing';
import { callMethod } from '../tree/call-method';
import { keepBinding, unbind, type EventBinding } from '../tree/event-delivery';
import { afterLayout } from '../tree/flush';
import { placeNow } from '../tree/measure';
import { saidIn } from '../tree/native-style';
import type { NativeNode } from '../tree/native-tree';
import { hearSize } from './measured';

/** Lynx's binding that hears of an event before what is within, which may keep it to itself (`ElementEventBindType`). */
const CAPTURE = 2;

/** For how long a box glides on, in milliseconds, at the speed the finger let it go with. */
const GLIDE = 300;
/** From how many pixels in a millisecond on it was let go on the move. */
const FLICK = 0.25;
/** How far back the speed is taken from, and after how long without a move the finger held it still, in milliseconds. */
const RECENT = 100;
/** How long it stands still before it goes to its place. */
const REST = 120;
/** How often it is looked for again, when it is on its way and does not move, before it counts as cut short. Desktops hung for half a second. */
const PATIENCE = 5;
/** How far beside the place that it was sent to Lynx may stop, in pixels. */
const BESIDE = 4;
/** How near a place has to be with `proximity`, as a part of what is seen. */
const NEAR = 0.3;

/** A place to rest: how far the box is scrolled there. */
export interface RestPlace {
  readonly at: number;
  /** Whether it may not be passed at once: `scroll-snap-stop: always`. */
  readonly isStop: boolean;
}

/** Where a box goes that is at `from`, and glides on at `speed`. Undefined where it may stay wherever that ends. */
export function restPlace(places: readonly RestPlace[], from: number, speed: number, strictness: 'mandatory' | 'proximity', seen: number): number | undefined {
  const end = from + speed * GLIDE;
  let best: RestPlace | undefined;
  for (const place of places) {
    if (best === undefined || Math.abs(place.at - end) < Math.abs(best.at - end)) {
      best = place;
    }
  }
  if (best !== undefined && Math.abs(speed) >= FLICK) {
    const way = Math.sign(speed);
    const ahead = places.filter(({ at }) => (at - from) * way > 1).sort((one, other) => (one.at - other.at) * way);
    if (ahead.length > 0 && (best.at - from) * way <= 1) {
      // However short the flick was, it goes on to the next.
      best = ahead[0]!;
    }
    best = ahead.find(({ at, isStop }) => isStop && (best!.at - at) * way > 0) ?? best;
  }
  return best === undefined || (strictness === 'proximity' && Math.abs(best.at - end) > seen * NEAR) ? undefined : best.at;
}

export class Snapping {
  strictness: 'mandatory' | 'proximity' = 'mandatory';
  private isHeld = false;
  /** Where it was in the last moments. */
  private moves: { readonly at: number; readonly time: number }[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** How often it began to wait for a standstill, to know the last time from an earlier one. */
  private waits = 0;
  /** Where it was sent last, and from where. */
  private asked: { readonly to: number; readonly from: number } | undefined;
  /** How often it is still looked for on its way there. */
  private patience = 0;
  /** What it rests at, to stay there as the box or what is in it gets another size. */
  private restsAt: NativeNode | undefined;
  /** Whether it stands still there. */
  isStill = false;
  private seen: number | undefined;
  private readonly binding: EventBinding;
  private readonly stopSizes: () => void;

  constructor(private readonly node: NativeNode, readonly axis: Axis) {
    this.binding = {
      listeners: new Set(),
      native: ({ type }) => (type === 'touchstart' ? this.held() : this.letGo()),
      heard: ['touchstart', 'touchend', 'touchcancel'].map((name) => ({ name, options: { bind_type: CAPTURE } })),
    };
    keepBinding(node, 'snapping', this.binding);
    this.stopSizes = hearSize(node, ({ width, height }) => {
      const seen = axis === 'x' ? width : height;
      const isOther = this.seen !== undefined && seen !== this.seen;
      this.seen = typeof seen === 'number' ? seen : this.seen;
      if (isOther) {
        this.stay();
      }
    });
  }

  /** What is in it was laid out with another size: a page came in front of the one it rests at, or left. */
  contentLaidOut(): void {
    if (this.isStill) {
      afterLayout(() => {
        if (this.isStill && this.node.snapping === this) {
          this.stay();
        }
      });
    }
  }

  /** Be at what it rests at, wherever that is now. */
  private stay(): void {
    if (this.restsAt?.isConnected === true) {
      const place = this.places().find(({ node: at }) => at === this.restsAt);
      const from = this.drawnAt();
      if (place !== undefined && from !== undefined && Math.abs(place.at - from) > 1) {
        this.go(place.at, from, false);
      }
    }
  }

  end(): void {
    clearTimeout(this.timer);
    unbind(this.node, 'snapping', this.binding);
    this.stopSizes();
    this.node.snapping = undefined;
  }

  /** It has moved, as a `scroll` event of Lynx's says. */
  moved(at: number): void {
    const time = Date.now();
    this.moves = [...this.moves.filter((move) => time - move.time <= RECENT), { at, time }];
    this.isStill = false;
    this.restSoon();
  }

  /** Where it goes when the app sends it to `offset`. Undefined where it may stay there. */
  placeFor(offset: number): number | undefined {
    return restPlace(this.places(), offset, 0, this.strictness, this.seen ?? 0);
  }

  /** The app has it glide to `to`, which may be further than it goes. */
  sentTo(to: number): void {
    const [around, content] = this.boxes();
    const from = this.drawnAt();
    if (around !== undefined && content !== undefined && from !== undefined) {
      this.asked = { to: Math.min(to, Math.max(0, content.size - around.size)), from };
      this.patience = PATIENCE;
    }
  }

  private held(): void {
    this.isHeld = true;
    this.isStill = false;
    this.asked = undefined;
    this.moves = [];
    clearTimeout(this.timer);
  }

  private letGo(): void {
    this.isHeld = false;
    const [first, last] = [this.moves[0], this.moves.at(-1)];
    if (first === undefined || last === undefined) {
      // A tap, or the finger moved something else.
      this.restSoon();
      return;
    }
    const time = last.time - first.time;
    this.rest(time === 0 || Date.now() - last.time > RECENT ? 0 : (last.at - first.at) / time);
  }

  private restSoon(): void {
    clearTimeout(this.timer);
    this.waits++;
    if (!this.isHeld) {
      this.timer = setTimeout(() => this.rest(0, false), REST);
    }
  }

  /**
   * Nothing was heard of it for a while, and it is at `from`, between two places. That is also so when the device hangs for a moment
   * while the box is on its way, and to go to the nearest place then would stop it halfway. So it goes there only if it is at `from`
   * still after two drawn frames.
   */
  private restIfStill(from: number): void {
    const { waits } = this;
    const look = (frames: number) => {
      afterDrawing(this, () => {
        // Something moved it meanwhile, or holds it: that looks again by itself.
        if (waits !== this.waits || this.isHeld) {
          return;
        }
        if (frames > 1) {
          look(frames - 1);
        } else if (Math.abs((this.drawnAt() ?? from) - from) < 1) {
          this.rest(0);
        } else {
          this.restSoon();
        }
      });
    };
    look(2);
  }

  /** Come to rest from where it is. `isSure`: that nothing moves it any more. */
  private rest(speed: number, isSure = true): void {
    if (isDestroyed() || !this.node.isConnected || this.node.element === undefined) {
      return;
    }
    const places = this.places();
    const from = this.drawnAt();
    if (from === undefined) {
      return;
    }
    const { asked } = this;
    if (!isSure && asked !== undefined && Math.abs(asked.to - from) > BESIDE && (asked.to - from) * (from - asked.from) >= 0) {
      // Between where it left and where it was sent it is on its way, however long nothing was heard: the desktop's Lynx may draw
      // nothing for half a second, and then goes on. The nearest place would be one that it only passes.
      if (this.patience-- > 0) {
        this.restSoon();
        return;
      }
      if (Math.abs(asked.from - from) >= 1) {
        this.go(asked.to, from, true);
        return;
      }
    }
    const to = restPlace(places, from, speed, this.strictness, this.seen ?? 0);
    const isThere = to === undefined || Math.abs(to - from) <= 1;
    if (!isThere && !isSure) {
      this.restIfStill(from);
      return;
    }
    this.restsAt = places.find(({ at }) => at === to)?.node;
    this.isStill = isThere;
    if (this.isStill) {
      this.asked = undefined;
    }
    if (to !== undefined && (speed !== 0 || !this.isStill)) {
      this.go(to, from, true);
    }
  }

  /** Go from where it stands. Lynx may stop a little beside the place, and asked from right there it would do so again. */
  private go(to: number, from: number, smooth: boolean): void {
    const { asked } = this;
    const isAskedAgain = asked !== undefined && asked.to === to && Math.abs(asked.from - from) < 1 && Math.abs(to - from) <= BESIDE;
    if (!isAskedAgain || !smooth) {
      this.asked = { to, from };
      this.patience = PATIENCE;
      callMethod(this.node, 'scrollTo', { offset: to, smooth });
    }
  }

  /** How far it is scrolled on the screen. */
  private drawnAt(): number | undefined {
    const [around, content] = this.boxes();
    return around === undefined || content === undefined ? undefined : around.start - content.start;
  }

  private boxes(): readonly [around: Span | undefined, content: Span | undefined] {
    const { node, axis } = this;
    return [spanOf(node.element, axis), spanOf(node.flow?.inner, axis)];
  }

  /** The places where it may rest, by what is in it. */
  private places(): (RestPlace & { readonly node: NativeNode })[] {
    const [around, content] = this.boxes();
    if (around === undefined || content === undefined) {
      return [];
    }
    const { axis, node } = this;
    const [before, after] = axis === 'x' ? ['left', 'right'] as const : ['top', 'bottom'] as const;
    const most = Math.max(0, content.size - around.size);
    const start = around.start + pixelsAt(node, `padding-${before}`, around.size);
    const end = around.start + around.size - pixelsAt(node, `padding-${after}`, around.size);
    const places: (RestPlace & { readonly node: NativeNode })[] = [];
    const look = (parent: NativeNode) => {
      for (const child of parent.childNodes) {
        const align = alignedAs(saidOf(child, 'scroll-snap-align', 'snapAlign') ?? '', axis);
        const box = align === undefined ? undefined : spanOf(child.outerElement, axis);
        if (box !== undefined) {
          const from = box.start - pixelsAt(child, `margin-${before}`, 0);
          const to = box.start + box.size + pixelsAt(child, `margin-${after}`, 0);
          const away = align === 'start' ? from - start : align === 'end' ? to - end : (from + to - start - end) / 2;
          places.push({
            at: Math.max(0, Math.min(around.start - content.start + away, most)),
            isStop: saidOf(child, 'scroll-snap-stop', 'snapStop') === 'always',
            node: child,
          });
        }
        if (!child.isScrollable) {
          // What is in another box that scrolls is that one's to rest at.
          look(child);
        }
      }
    };
    look(node);
    return places;
  }
}

/** Where a box begins, and how large it is, one way. */
interface Span {
  readonly start: number;
  readonly size: number;
}

function spanOf(element: NativeNode['element'], axis: Axis): Span | undefined {
  const place = element === undefined ? undefined : placeNow(element);
  return place === undefined ? undefined : axis === 'x' ? { start: place.left, size: place.width } : { start: place.top, size: place.height };
}

/** What an element's own `style` or its rules say of one of these. */
function saidOf(node: NativeNode, name: string, hint: 'snapType' | 'snapAlign' | 'snapStop'): string | undefined {
  const own = saidIn(node.getAttribute('style') ?? '', name);
  const said = own ?? (node.allClasses === '' ? undefined : hintsOf(node)[hint]);
  // Tailwind's strictness is a variable that has no value until a class gives it one.
  return said === undefined ? undefined : valueAt(said, node) ?? said.replace(/\s*var\([^]*/, '');
}

/** The room it asks for beside where it rests, in pixels: its `scroll-padding` or its `scroll-margin`. */
function pixelsAt(node: NativeNode, side: `${'padding' | 'margin'}-${'top' | 'right' | 'bottom' | 'left'}`, seen: number): number {
  const said = node.allClasses === '' ? undefined : hintsOf(node).restRoom?.[side];
  const value = said === undefined ? undefined : valueAt(said, node);
  if (value === undefined) {
    return 0;
  }
  const [, size, unit] = /^(-?[\d.]+)(px|rem|em|%)?$/.exec(withSumsWorkedOut(value)) ?? [];
  return Number(size ?? 0) * (unit === '%' ? seen / 100 : unit === 'px' || unit === undefined ? 1 : 16);
}

/** Have a box rest where its styles say, or no more (`Flow.settle`). */
export function keepSnapping(node: NativeNode): void {
  const axis = node.flow?.scrolls;
  const type = axis === undefined ? undefined : saidOf(node, 'scroll-snap-type', 'snapType');
  const strictness = type === undefined ? undefined : snapsAs(type, axis!);
  if (node.snapping !== undefined && (strictness === undefined || node.snapping.axis !== axis)) {
    node.snapping.end();
  }
  if (strictness !== undefined) {
    node.snapping ??= new Snapping(node, axis!);
    node.snapping.strictness = strictness;
  }
}
