/**
 * `transition`, `animation` and `animate()` for the parts of a drawing: a ring that fills up, a line that draws itself.
 *
 * Lynx moves whole elements, and a shape is none: it is a word in the text of the drawing. So the page works out where each
 * is and gives Lynx the drawing again for each frame, for as long as something in it moves. The styles are not looked up
 * again for that, only what moves is written anew (`drawing-styles.ts`).
 *
 * Only the pages of apps that move a shape have this file (`src/build/native-build.ts`). It says so to `drawing-styles.ts`
 * as it loads.
 */
import { toLynxKeyframes, type AnimateOptions, type Frames, type PlayedAnimation } from '../../lynx/tree/animate';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { drawnSteps } from '../../lynx/styles/style-notes';
import { colorFrom, type Rgba } from '../../src/shared/colors';
import { isForDrawing, isForShapesToo, isTiming, PASSED_ON } from '../../src/shared/drawings';
import { between } from './between';
import { moveShapesBy, plainPaint, type Follow, type Mover } from './drawing-styles';
import { animateShapesBy, redraw } from './redraw';
import { animationsOf, easeOf, placeIn, transitionsOf, type Animation, type Ease, type Timing, type Transition } from './timing';

/** A property on its way from one value to the next. */
interface Going {
  readonly from: string;
  readonly to: string;
  readonly start: number;
  readonly duration: number;
  readonly delay: number;
  readonly ease: Ease;
}

/** What an animation says of one property: its values in their order, from 0 to 1. */
type Track = readonly { readonly at: number; readonly value: string; readonly ease: Ease }[];

interface Played {
  timing: Timing;
  tracks: ReadonlyMap<string, Track>;
  /** The easing for all of its frames together, which code may give one. */
  readonly whole?: Ease;
  /** Since when it plays, or how much of its time was gone as it was paused. */
  start: number;
  held: number | undefined;
}

interface State {
  /** What the styles said the last time, with `currentColor` as the color that it was. */
  targets: ReadonlyMap<string, string> | undefined;
  readonly going: Map<string, Going>;
  /** The animations of its styles, by their names. */
  played: Map<string, Played>;
  readonly scripted: Set<Scripted>;
}

const states = new WeakMap<NativeNode, State>();

/** What is known of how a shape moves. */
function stateOf(shape: NativeNode): State {
  let state = states.get(shape);
  if (state === undefined) {
    state = { targets: undefined, going: new Map(), played: new Map(), scripted: new Set() };
    states.set(shape, state);
  }
  return state;
}

/** What a property is where nothing says it. */
const FIRST: Readonly<Record<string, string>> = {
  fill: 'black', opacity: '1', 'fill-opacity': '1', 'stroke-opacity': '1', 'stop-opacity': '1', 'flood-opacity': '1',
  'stroke-width': '1', 'stroke-dashoffset': '0', 'stroke-miterlimit': '4', transform: 'none', 'transform-origin': '0 0',
  cx: '0', cy: '0', r: '0', rx: '0', ry: '0', x: '0', y: '0',
};

const IS_HERE = /currentcolor/i;

const colorOf = (paint: string): Rgba | undefined => colorFrom(plainPaint(paint));

function mayMove(name: string): boolean {
  return (isForDrawing(name) || isForShapesToo(name)) && !isTiming(name) && name !== 'display' && name !== 'visibility';
}

/** See what of `shape` moves from now on. */
const follow: Follow = (shape, { values, said, isRoot, inherited, color, near, workOut }) => {
  const now = performance.now();
  const state = stateOf(shape);
  const before = state.targets;
  const targets = new Map<string, string>();
  const byColor = new Set<string>();
  values.forEach((value, name) => {
    if (!mayMove(name) || (isRoot && !PASSED_ON.has(name))) {
      return;
    }
    if (IS_HERE.test(value)) {
      byColor.add(name);
      targets.set(name, value.replace(/currentcolor/gi, color() ?? 'black'));
    } else {
      targets.set(name, value);
    }
  });
  if (before !== undefined) {
    const own = transitionsOf(said);
    const fallback = (name: string) => inherited(name) ?? FIRST[name];
    for (const name of new Set([...before.keys(), ...targets.keys()])) {
      const [was, is] = [before.get(name) ?? fallback(name), targets.get(name) ?? fallback(name)];
      if (was !== is) {
        const spec = coverOf(own, name) ?? wayOf(near, byColor.has(name) ? 'color' : isRoot ? name : undefined);
        begin(state.going, name, was, is, spec, now);
      }
    }
  }
  state.targets = targets;
  playAnimations(state, animationsOf(said), workOut, now);
  return state.going.size > 0 || state.played.size > 0 || state.scripted.size > 0 ? moverOf(state, values, inherited, isRoot) : undefined;
};

/** The last one that counts for a property. */
function coverOf(transitions: readonly Transition[], name: string): Transition | undefined {
  return transitions.findLast((one) => one.name === name || one.name === 'all');
}

/** That of the nearest element around which has one: from there the color comes, or what the drawing is given further. */
function wayOf(near: readonly ReadonlyMap<string, string | undefined>[], name: string | undefined): Transition | undefined {
  for (const said of name === undefined ? [] : near) {
    const found = coverOf(transitionsOf(said), name!);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

function begin(going: Map<string, Going>, name: string, was: string | undefined, is: string | undefined, way: Transition | undefined, now: number): void {
  const earlier = going.get(name);
  going.delete(name);
  const canMove = way !== undefined && way.duration + way.delay > 0 && was !== undefined && is !== undefined;
  const from = earlier === undefined ? was : shownOf(name, earlier, now);
  if (!canMove || from === undefined || between(name, from, is, 0.5, colorOf) === undefined) {
    return;
  }
  // One that turns back halfway takes only as long as it came.
  const share = earlier !== undefined && earlier.from === is ? Math.min(1, Math.max(0, (now - earlier.start - earlier.delay) / earlier.duration)) : 1;
  going.set(name, { from, to: is, start: now, duration: way.duration * share, delay: way.delay, ease: way.ease });
}

function shownOf(name: string, { from, to, start, duration, delay, ease }: Going, now: number): string {
  const time = now - start - delay;
  return time <= 0 ? from : time >= duration ? to : between(name, from, to, ease(time / duration), colorOf) ?? to;
}

/** Begin the animations that are new to an element, and leave those that it has no more. */
function playAnimations(state: State, animations: readonly Animation[], workOut: (value: string) => string | undefined, now: number): void {
  if (animations.length === 0 && state.played.size === 0) {
    return;
  }
  const played = new Map<string, Played>();
  for (const animation of animations) {
    const steps = drawnSteps(animation.name);
    if (steps === undefined) {
      continue;
    }
    const frames = steps.flatMap(({ at, said, easing }) => at.map((place) => ({ at: place, said, ease: easing === undefined ? animation.ease : easeOf(easing) })));
    const tracks = tracksOf(frames, workOut);
    const one = state.played.get(animation.name) ?? { timing: animation, tracks, start: now, held: undefined };
    if (animation.isPaused) {
      one.held ??= now - one.start;
    } else if (one.held !== undefined) {
      one.start = now - one.held;
      one.held = undefined;
    }
    one.timing = animation;
    one.tracks = tracks;
    played.set(animation.name, one);
  }
  state.played = played;
}

/** The frames apart for each property. */
function tracksOf(
  frames: readonly { readonly at: number; readonly said: Readonly<Record<string, string | number>>; readonly ease: Ease }[],
  workOut: (value: string) => string | undefined,
): ReadonlyMap<string, Track> {
  const tracks = new Map<string, { at: number; value: string; ease: Ease }[]>();
  for (const { at, said, ease } of [...frames].sort((one, other) => one.at - other.at)) {
    for (const [name, given] of Object.entries(said)) {
      const value = mayMove(name) ? workOut(String(given)) : undefined;
      if (value !== undefined) {
        const track = tracks.get(name) ?? [];
        tracks.set(name, track);
        // Of two for the same moment the later one counts.
        track.splice(track.at(-1)?.at === at ? track.length - 1 : track.length, 1, { at, value, ease });
      }
    }
  }
  return tracks;
}

function moverOf(state: State, rest: ReadonlyMap<string, string>, inherited: (name: string) => string | undefined, isRoot: boolean): Mover {
  // `rest` is what the shape has without them, which an animation begins and ends with where its frames do not say it.
  const resting = new Map(rest);
  const fallback = (name: string) => resting.get(name) ?? inherited(name) ?? FIRST[name];
  return (values) => {
    const now = performance.now();
    let goesOn = false;
    const play = ({ timing, tracks, whole = (share) => share, start, held }: Played, isAhead = false) => {
      const place = placeIn(timing, held ?? now - start);
      goesOn ||= place.goesOn && held === undefined;
      if (place.share !== undefined) {
        const share = whole(place.share);
        tracks.forEach((track, name) => {
          const value = (!isRoot || PASSED_ON.has(name)) && (isAhead || !state.going.has(name)) ? valueIn(name, track, share, fallback(name)) : undefined;
          if (value !== undefined) {
            values.set(name, value);
          }
        });
      }
    };
    state.played.forEach((one) => play(one));
    state.going.forEach((one, name) => {
      if (now - one.start - one.delay >= one.duration) {
        state.going.delete(name);
      } else {
        values.set(name, shownOf(name, one, now));
        goesOn = true;
      }
    });
    state.scripted.forEach((one) => play(one.played, true));
    return goesOn;
  };
}

/** What a property is at `share` of its frames. `rest` stands at either end that they do not say. */
function valueIn(name: string, track: Track, share: number, rest: string | undefined): string | undefined {
  const next = track.findIndex(({ at }) => at > share);
  const [before, after] = next === -1 ? [track.at(-1), undefined] : [track[next - 1], track[next]];
  if (before?.at === share || (after === undefined && before!.at === 1)) {
    return before!.value;
  }
  const [from, to] = [before?.value ?? rest, after?.value ?? rest];
  const [start, end] = [before?.at ?? 0, after?.at ?? 1];
  const part = (before ?? track[0]!).ease((share - start) / (end - start));
  if (from === undefined || to === undefined) {
    return from ?? to;
  }
  // Two with nothing between them change halfway.
  return between(name, from, to, part, colorOf) ?? (part < 0.5 ? from : to);
}

// ---- From code -----------------------------------------------------------------------------------

/** One that code began, `shape.animate(…)`, with the part of the web's `Animation` that an element's has (`lynx/tree/animate.ts`). */
class Scripted implements PlayedAnimation {
  playState: PlayedAnimation['playState'] = 'running';
  readonly finished: Promise<PlayedAnimation>;
  onfinish: (() => unknown) | null = null;
  oncancel: (() => unknown) | null = null;
  readonly played: Played;
  private readonly shape: NativeNode;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private settle!: { readonly resolve: (animation: PlayedAnimation) => void; readonly reject: (reason: unknown) => void };

  constructor(shape: NativeNode, frames: Frames, options: number | AnimateOptions = {}) {
    this.shape = shape;
    const { duration = 0, delay = 0, easing = 'linear', fill = 'none', iterations = 1, direction = 'normal' } = typeof options === 'number' ? { duration: options } : options;
    const steps = Object.entries(toLynxKeyframes(frames)).map(([place, said]) => ({
      at: Number.parseFloat(place) / 100,
      said,
      ease: easeOf(String(said['animation-timing-function'] ?? 'linear')),
    }));
    this.played = {
      timing: { duration, delay, count: iterations, direction, fill },
      tracks: tracksOf(steps, (value) => value),
      whole: easeOf(easing),
      start: performance.now(),
      held: undefined,
    };
    this.finished = new Promise((resolve, reject) => {
      this.settle = { resolve, reject };
    });
    // Nobody has to wait for it.
    this.finished.catch(() => undefined);
    stateOf(shape).scripted.add(this);
    this.goOn();
  }

  cancel(): void {
    if (this.playState === 'idle') {
      return;
    }
    const wasRunning = this.playState !== 'finished';
    clearTimeout(this.timer);
    this.playState = 'idle';
    this.leave();
    if (wasRunning) {
      this.oncancel?.();
      this.settle.reject(new DOMException('The animation was canceled.', 'AbortError'));
    }
  }

  pause(): void {
    if (this.playState === 'running') {
      clearTimeout(this.timer);
      this.playState = 'paused';
      this.played.held = performance.now() - this.played.start;
      redraw(this.shape);
    }
  }

  play(): void {
    if (this.playState === 'paused') {
      this.playState = 'running';
      this.played.start = performance.now() - this.played.held!;
      this.played.held = undefined;
      this.goOn();
    }
  }

  private goOn(): void {
    const { delay, duration, count } = this.played.timing;
    const left = delay + duration * count - (performance.now() - this.played.start);
    if (Number.isFinite(left)) {
      this.timer = setTimeout(() => this.end(), Math.max(0, left));
    }
    redraw(this.shape);
  }

  private end(): void {
    this.playState = 'finished';
    if (!/^(?:forwards|both)$/.test(this.played.timing.fill)) {
      this.leave();
    }
    this.onfinish?.();
    this.settle.resolve(this);
  }

  private leave(): void {
    stateOf(this.shape).scripted.delete(this);
    redraw(this.shape);
  }
}

moveShapesBy(follow);
animateShapesBy((shape, frames, options) => new Scripted(shape, frames, options));
