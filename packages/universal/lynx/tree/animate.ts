/**
 * Animating an element from code, as the web does with `element.animate()`:
 *
 *     await card.animate({ opacity: [0, 1], transform: ['scale(0.9)', 'scale(1)'] }, 200).finished;
 *
 * Lynx runs it natively, off the thread the app runs on (`__ElementAnimate`). This turns the web's
 * keyframes and options into Lynx's, and gives back the part of the web's `Animation` that says when
 * it has ended. An app also reaches it through `leave`, which waits for `finished`; the page's own
 * motion uses it too (`page-motion.ts`).
 *
 * An element runs one animation at a time: a new one takes the place of the last, and of one its CSS
 * started.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/Element/animate
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { flushPage } from './flush';
import { listen, unlisten } from './listeners';
import { withOneTransform } from '../styles/own-moves';
import { easeWhole } from './whole-easing';
import { EASE } from '../../src/shared/easings';
import type { Moves } from '../../src/shared/moves';

/** A style at one moment: `{ opacity: 0, transform: 'translateX(40px)', offset: 0.5 }`. */
export type Frame = Readonly<Record<string, string | number | undefined>>;

/** A list of moments, or each property with its values: `{ opacity: [0, 1] }`. */
export type Frames = readonly Frame[] | Readonly<Record<string, string | number | readonly (string | number)[]>>;

export interface AnimateOptions {
  /** In milliseconds. */
  readonly duration?: number;
  readonly delay?: number;
  readonly easing?: string;
  readonly fill?: 'none' | 'forwards' | 'backwards' | 'both' | 'auto';
  readonly iterations?: number;
  readonly direction?: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse';
}

/** Lynx's operations (`AnimationOperation` in `@lynx-js/type-element-api`, whose enum is only declared). */
const START = 0;
const PLAY = 1;
const PAUSE = 2;
const CANCEL = 3;

let lastName = 0;

/** The animation each element runs now. */
const running = new WeakMap<ElementRef, ElementAnimation>();

/** One animation, as far as it can be followed: the web's `Animation`. A shape in a drawing has one of its own (`elements/svg/shape-motion.ts`). */
export interface PlayedAnimation {
  playState: 'running' | 'paused' | 'finished' | 'idle';
  /** Settles when the animation has ended, and rejects when it is canceled, as the web's does. */
  readonly finished: Promise<PlayedAnimation>;
  onfinish: (() => unknown) | null;
  oncancel: (() => unknown) | null;
  cancel(): void;
  pause(): void;
  play(): void;
}

export class ElementAnimation implements PlayedAnimation {
  playState: PlayedAnimation['playState'] = 'running';
  readonly finished: Promise<ElementAnimation>;
  onfinish: (() => unknown) | null = null;
  oncancel: (() => unknown) | null = null;

  private readonly name = `auwla-${++lastName}`;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** How long it still has to run, and since when, for pausing. */
  private left: number;
  private since = Date.now();
  private settle!: { resolve(animation: ElementAnimation): void; reject(reason: unknown): void };

  constructor(private readonly element: ElementRef, frames: Frames, options: number | AnimateOptions = {}, resting: Moves = {}) {
    const settings = typeof options === 'number' ? { duration: options } : options;
    const { duration = 0, delay = 0, easing = 'linear', fill = 'none', iterations = 1, direction = 'normal' } = settings;

    this.finished = new Promise((resolve, reject) => {
      this.settle = { resolve, reject };
    });
    // Nobody has to wait for it.
    this.finished.catch(() => undefined);

    running.get(element)?.replaced();
    running.set(element, this);
    const { steps, easing: eased } = easeWhole(toLynxKeyframes(frames, resting), easing);
    if (Object.values(steps).some(({ transform }) => transform !== undefined)) {
      // Android draws a plain element as a part of what it is in, and does not move it then.
      __SetAttribute(element, 'flatten', false);
    }
    this.send(START, steps, {
      name: this.name,
      // The web's names, which the engine takes, though Lynx's own types call some differently.
      duration,
      delay,
      easing: eased,
      fill: fill === 'auto' ? 'none' : fill,
      iterations,
      direction,
    });

    this.left = delay + duration * iterations;
    this.countDown();
  }

  /** Stop, and show the element as it is without it. */
  cancel(): void {
    if (this.playState === 'idle') {
      return;
    }
    const wasRunning = this.playState !== 'finished';
    this.stop('idle');
    if (running.get(this.element) === this) {
      running.delete(this.element);
      this.send(CANCEL);
    }
    if (wasRunning) {
      this.oncancel?.();
      this.settle.reject(new DOMException('The animation was canceled.', 'AbortError'));
    }
  }

  pause(): void {
    if (this.playState === 'running') {
      this.left -= Date.now() - this.since;
      this.stop('paused');
      this.send(PAUSE);
    }
  }

  play(): void {
    if (this.playState === 'paused') {
      this.playState = 'running';
      this.send(PLAY);
      this.countDown();
    }
  }

  /** @internal Another animation has taken the element. */
  replaced(): void {
    if (this.playState === 'running' || this.playState === 'paused') {
      this.end();
    }
  }

  private countDown(): void {
    this.since = Date.now();
    if (Number.isFinite(this.left)) {
      this.timer = setTimeout(() => this.end(), Math.max(0, this.left));
    }
  }

  private end(): void {
    this.stop('finished');
    this.onfinish?.();
    this.settle.resolve(this);
    // Whoever waited for it may change the page now, where nothing else brings a flush.
    showSoon();
  }

  private stop(state: 'paused' | 'finished' | 'idle'): void {
    clearTimeout(this.timer);
    this.playState = state;
  }

  private send(operation: number, ...rest: unknown[]): void {
    if (!isDestroyed()) {
      (__ElementAnimate as (element: ElementRef, args: unknown[]) => void)(this.element, [operation, this.name, ...rest]);
      // The code that animates may write nothing else, and then no flush would follow.
      showSoon();
    }
  }
}

let flushScheduled = false;

/** Flush once the current work is done, whatever it is. */
function showSoon(): void {
  if (!flushScheduled) {
    flushScheduled = true;
    setTimeout(() => {
      flushScheduled = false;
      if (!isDestroyed()) {
        flushPage();
      }
    }, 0);
  }
}

/**
 * The web's keyframes as Lynx takes them: each moment's style by its place in percent. A moment
 * without an `offset` lies evenly between the ones that have one, and the first and last are the
 * start and the end. `resting` is how the element's own `style` moves it: a frame with a `transform` leaves its `rotate`.
 */
export function toLynxKeyframes(frames: Frames, resting: Moves = {}): Record<string, Record<string, string | number>> {
  const moments = isList(frames) ? frames : momentsOf(frames);
  // One moment is where the animation ends; it starts from the element as it is.
  const offsets = moments.length === 1 ? [1] : evenOffsets(moments);

  const keyframes: Record<string, Record<string, string | number>> = moments.length === 1 ? { '0%': {} } : {};
  for (const [index, moment] of moments.entries()) {
    const style: Record<string, string | number> = {};
    for (const [name, value] of Object.entries(moment)) {
      if (value === undefined || name === 'offset' || name === 'composite') continue;
      style[name === 'easing' ? 'animation-timing-function' : cssName(name)] = name === 'easing' && value === 'ease' ? EASE : value;
    }
    const at = `${Math.round(offsets[index]! * 10_000) / 100}%`;
    keyframes[at] = { ...keyframes[at], ...style };
  }
  return withOneTransform(keyframes, resting);
}

function isList(frames: Frames): frames is readonly Frame[] {
  return Array.isArray(frames);
}

/** `{ opacity: [0, 1] }` as a list of moments. Properties with fewer values are spread evenly. */
function momentsOf(properties: Exclude<Frames, readonly Frame[]>): Frame[] {
  const byOffset = new Map<number, Record<string, string | number>>();
  for (const [name, given] of Object.entries(properties)) {
    const values = Array.isArray(given) ? given as readonly (string | number)[] : [given as string | number];
    for (const [index, value] of values.entries()) {
      const offset = values.length === 1 ? 1 : index / (values.length - 1);
      byOffset.set(offset, { ...byOffset.get(offset), [name]: value });
    }
  }
  if (!byOffset.has(0)) {
    byOffset.set(0, {});
  }
  return [...byOffset].sort(([one], [other]) => one - other).map(([offset, style]) => ({ ...style, offset }));
}

function evenOffsets(moments: readonly Frame[]): number[] {
  const offsets = moments.map(({ offset }) => (typeof offset === 'number' ? offset : undefined));
  offsets[0] ??= 0;
  offsets[offsets.length - 1] ??= 1;

  let known = 0;
  for (let index = 1; index < offsets.length; index++) {
    const offset = offsets[index];
    if (offset === undefined) continue;
    const step = (offset - offsets[known]!) / (index - known);
    for (let between = known + 1; between < index; between++) {
      offsets[between] = offsets[known]! + step * (between - known);
    }
    known = index;
  }
  return offsets as number[];
}

/** `backgroundColor` as CSS writes it: `background-color`. */
function cssName(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** How long an animation a class starts may take to begin: a few frames. */
const SOON = 100;

/** Settles once the CSS animations and transitions about to begin on `element` have ended. */
export function comingAnimations(element: ElementRef): Promise<void> {
  return new Promise((resolve) => {
    let going = 0;
    const listeners: Record<string, () => void> = {
      animationstart: () => { going++; },
      transitionstart: () => { going++; },
      animationend: () => ended(),
      transitionend: () => ended(),
      animationcancel: () => ended(),
    };
    const done = () => {
      clearTimeout(noneBegan);
      if (!isDestroyed()) {
        for (const [name, listener] of Object.entries(listeners)) {
          unlisten(element, name, listener);
        }
      }
      resolve();
      // What waited for it, an element that leaves, is taken off the page now, where nothing else brings a flush.
      showSoon();
    };
    const ended = () => {
      going--;
      if (going <= 0) done();
    };

    const noneBegan = setTimeout(() => {
      if (going === 0) done();
    }, SOON);
    for (const [name, listener] of Object.entries(listeners)) {
      listen(element, name, listener);
    }
  });
}

/**
 * Settles once the CSS animations that a class has just begun on `element` have ended, or soon where it began none. Those of
 * what is in the element count for nothing: a page that comes may hold a sign that turns for ever.
 */
export function animationsOver(element: ElementRef): Promise<void> {
  return new Promise((resolve) => {
    const id = __GetElementUniqueID(element);
    let going = 0;
    const isOwn = ({ target }: ElementEvent) => {
      const { uid } = (target ?? {}) as { readonly uid?: unknown };
      return uid === undefined || uid === id;
    };
    const began = (event: ElementEvent) => {
      going += isOwn(event) ? 1 : 0;
    };
    const ended = (event: ElementEvent) => {
      if (isOwn(event)) {
        going -= 1;
        if (going <= 0) {
          done();
        }
      }
    };
    const heard = { animationstart: began, animationend: ended, animationcancel: ended };
    const done = () => {
      clearTimeout(noneBegan);
      if (!isDestroyed()) {
        Object.entries(heard).forEach(([name, listener]) => unlisten(element, name, listener));
      }
      resolve();
    };
    // Building the page that comes may take longer than an animation does, and it begins as that is first drawn.
    const noneBegan = setTimeout(() => {
      if (going === 0) {
        done();
      }
    }, SOON * 4);
    Object.entries(heard).forEach(([name, listener]) => listen(element, name, listener));
  });
}
