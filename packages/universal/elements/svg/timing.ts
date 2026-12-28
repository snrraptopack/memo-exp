/**
 * `transition` and `animation` as the parts of a drawing have them: read from a style, with their easings as functions.
 *
 * https://www.w3.org/TR/css-transitions-1/ and https://www.w3.org/TR/css-animations-1/
 */
import { isEasing } from '../../src/shared/easings';
import { commaParts, words } from '../../src/shared/value-parts';

/** Which part of the way is gone at a part of the time, both from 0 to 1. */
export type Ease = (share: number) => number;

export interface Transition {
  /** The property, or `all`. */
  readonly name: string;
  /** In milliseconds, as all times here. */
  readonly duration: number;
  readonly delay: number;
  readonly ease: Ease;
}

export interface Timing {
  readonly duration: number;
  readonly delay: number;
  /** How often it goes, or `Infinity`. */
  readonly count: number;
  readonly direction: string;
  readonly fill: string;
}

export interface Animation extends Timing {
  /** That of its `@keyframes`. */
  readonly name: string;
  /** For the way from each frame to the next that says none itself. */
  readonly ease: Ease;
  readonly isPaused: boolean;
}

/** What the styles say of an element. */
type Said = ReadonlyMap<string, string | undefined>;

const TIME = /^[-+]?(?:\d*\.)?\d+m?s$/;

function msOf(time: string): number {
  return Number.parseFloat(time) * (time.endsWith('ms') ? 1 : 1000);
}

/** What was read, by the words for it: many shapes say the same. */
const readTransitions = new Map<string, readonly Transition[]>();
const readAnimations = new Map<string, readonly Animation[]>();

/** The transitions that `said` gives an element. One of a list that is behind another counts over it. */
export function transitionsOf(said: Said): readonly Transition[] {
  return read(said, 'transition', ['property', 'duration', 'delay', 'timing-function'], readTransitions, (each, own) => {
    const times = each.filter((word) => TIME.test(word));
    return {
      name: own('property') ?? each.find((word) => !TIME.test(word) && !isEasing(word)) ?? 'all',
      duration: msOf(own('duration') ?? times[0] ?? '0s'),
      delay: msOf(own('delay') ?? times[1] ?? '0s'),
      ease: easeOf(own('timing-function') ?? each.find(isEasing) ?? 'ease'),
    };
  });
}

const ANIMATION_PARTS = ['name', 'duration', 'delay', 'timing-function', 'iteration-count', 'direction', 'fill-mode', 'play-state'];

export function animationsOf(said: Said): readonly Animation[] {
  return read(said, 'animation', ANIMATION_PARTS, readAnimations, (each, own) => {
    const rest = [...each];
    const take = (fits: (word: string) => boolean) => {
      const at = rest.findIndex(fits);
      return at === -1 ? undefined : rest.splice(at, 1)[0];
    };
    const [duration, delay] = [take((word) => TIME.test(word)), take((word) => TIME.test(word))];
    const ease = take(isEasing);
    const count = own('iteration-count') ?? take((word) => /^(?:infinite|(?:\d*\.)?\d+)$/.test(word)) ?? '1';
    const direction = take((word) => /^(?:normal|(?:alternate-)?reverse|alternate)$/.test(word));
    const fill = take((word) => /^(?:none|forwards|backwards|both)$/.test(word));
    const state = take((word) => /^(?:running|paused)$/.test(word));
    return {
      name: own('name') ?? rest[0] ?? 'none',
      duration: msOf(own('duration') ?? duration ?? '0s'),
      delay: msOf(own('delay') ?? delay ?? '0s'),
      ease: easeOf(own('timing-function') ?? ease ?? 'ease'),
      count: count === 'infinite' ? Infinity : Number(count),
      direction: own('direction') ?? direction ?? 'normal',
      fill: own('fill-mode') ?? fill ?? 'none',
      isPaused: (own('play-state') ?? state) === 'paused',
    };
  });
}

/** Each part of a list such as `opacity 1s, fill 200ms`, with what the longer names say of the same one: `transition-delay`. */
function read<Read>(
  said: Said,
  name: string,
  parts: readonly string[],
  known: Map<string, readonly Read[]>,
  one: (words: readonly string[], own: (part: string) => string | undefined) => Read,
): readonly Read[] {
  let key = said.get(name) ?? '';
  for (const part of parts) {
    const value = said.get(`${name}-${part}`);
    if (value !== undefined) {
      key += `;${part}:${value}`;
    }
  }
  if (key === '' || key === 'none') {
    return [];
  }
  let found = known.get(key);
  if (found === undefined) {
    const lists = new Map(parts.map((part) => [part, commaParts(said.get(`${name}-${part}`) ?? '')]));
    const written = commaParts(said.get(name) ?? '');
    // As many as there are names.
    const count = Math.max(1, written.length, lists.get(parts[0]!)!.length);
    found = Array.from({ length: count }, (_, index) => one(words(written[index] ?? ''), (part) => {
      const list = lists.get(part)!;
      return list.length === 0 ? undefined : list[index % list.length];
    }));
    if (known.size >= 100) {
      known.clear();
    }
    known.set(key, found);
  }
  return found;
}

// ---- Easings -------------------------------------------------------------------------------------

const NAMED: Readonly<Record<string, string>> = {
  ease: 'cubic-bezier(0.25, 0.1, 0.25, 1)',
  'ease-in': 'cubic-bezier(0.42, 0, 1, 1)',
  'ease-out': 'cubic-bezier(0, 0, 0.58, 1)',
  'ease-in-out': 'cubic-bezier(0.42, 0, 0.58, 1)',
  'step-start': 'steps(1, start)',
  'step-end': 'steps(1, end)',
};

const eases = new Map<string, Ease>();

export function easeOf(said: string): Ease {
  const text = NAMED[said.trim()] ?? said.trim();
  let ease = eases.get(text);
  if (ease === undefined) {
    const numbers = (text.match(/-?(?:\d*\.)?\d+/g) ?? []).map(Number);
    ease = text.startsWith('cubic-bezier(') && numbers.length === 4
      ? alongCurve(numbers as [number, number, number, number])
      : text.startsWith('steps(') ? inSteps(numbers[0] ?? 1, text) : (share) => share;
    eases.set(text, ease);
  }
  return ease;
}

function alongCurve([x1, y1, x2, y2]: readonly [number, number, number, number]): Ease {
  const at = (one: number, two: number, t: number) => ((1 + 3 * one - 3 * two) * t + 3 * two - 6 * one) * t * t + 3 * one * t;
  return (share) => {
    if (share <= 0 || share >= 1) {
      return share <= 0 ? 0 : 1;
    }
    let [low, high] = [0, 1];
    let t = share;
    // Each turn halves what is left: after these it is less than anyone sees.
    for (let turn = 0; turn < 14; turn++) {
      if (at(x1, x2, t) < share) {
        low = t;
      } else {
        high = t;
      }
      t = (low + high) / 2;
    }
    return at(y1, y2, t);
  };
}

function inSteps(count: number, text: string): Ease {
  const jumpsFirst = /start|both/.test(text);
  const jumps = /jump-none/.test(text) ? count - 1 : /both/.test(text) ? count + 1 : count;
  return (share) => (share >= 1 ? 1 : (Math.floor(share * count) + (jumpsFirst ? 1 : 0)) / Math.max(jumps, 1));
}

// ---- Where one is --------------------------------------------------------------------------------

/** Where an animation is after `time`: how far from its first frame to its last, or undefined where it says nothing, and whether it goes on. */
export function placeIn({ duration, delay, count, direction, fill }: Timing, time: number): { readonly share: number | undefined; readonly goesOn: boolean } {
  const active = time - delay;
  const whole = count === 0 || duration === 0 ? 0 : duration * count;
  const directed = (turn: number, share: number) => {
    const isBack = direction === 'reverse' || (direction.startsWith('alternate') && (turn % 2 === 1) !== (direction === 'alternate-reverse'));
    return isBack ? 1 - share : share;
  };
  if (active < 0) {
    return { share: fill === 'backwards' || fill === 'both' ? directed(0, 0) : undefined, goesOn: true };
  }
  if (active >= whole) {
    // One that ends in the middle of a turn stays there.
    const last = Math.max(0, Math.ceil(count) - 1);
    return { share: fill === 'forwards' || fill === 'both' ? directed(last, count === 0 ? 0 : count - last) : undefined, goesOn: false };
  }
  const turn = Math.floor(active / duration);
  return { share: directed(turn, active / duration - turn), goesOn: true };
}
