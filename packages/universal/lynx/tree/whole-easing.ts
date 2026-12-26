/**
 * The easing of an `element.animate()` with more than two frames. On the web it is for the whole of it, and so it is in Lynx
 * on Android. On the desktop each way from one frame to the next has it. So the curve is cut where the frames are: each way
 * gets its own piece, and the animation itself is `linear`.
 */
import { EASE } from '../../src/shared/easings';

const NAMED: Readonly<Record<string, string>> = {
  ease: EASE,
  'ease-in': 'cubic-bezier(0.42, 0, 1, 1)',
  'ease-out': 'cubic-bezier(0, 0, 0.58, 1)',
  'ease-in-out': 'cubic-bezier(0.42, 0, 0.58, 1)',
};

type Steps = Record<string, Record<string, string | number>>;

const OWN = 'animation-timing-function';

export function easeWhole(steps: Steps, easing: string): { readonly steps: Steps; readonly easing: string } {
  const [x1, y1, x2, y2] = (NAMED[easing] ?? easing).match(/-?[\d.]+/g)?.map(Number) ?? [];
  const isCurve = easing in NAMED || easing.startsWith('cubic-bezier(');
  // One that goes beyond its ends passes some frames twice.
  const isCut = isCurve && y2 !== undefined && Math.min(y1!, y2) >= 0 && Math.max(y1!, y2) <= 1;
  if (Object.keys(steps).length < 3 || !isCut || Object.values(steps).some((style) => (style[OWN] ?? 'linear') !== 'linear')) {
    return { steps, easing: NAMED[easing] ?? easing };
  }

  const moments = Object.entries(steps).map(([place, style]) => ({ at: parseFloat(place) / 100, style })).sort((one, other) => one.at - other.at);
  // Where on the curve each frame is, from 0 to 1.
  const cuts = moments.map(({ at }) => {
    let [low, high] = [0, 1];
    for (let turn = 0; turn < 30; turn++) {
      const middle = (low + high) / 2;
      [low, high] = between(y1!, y2, middle, middle, middle) < at ? [middle, high] : [low, middle];
    }
    return at === 0 || at === 1 ? at : high;
  });
  return {
    easing: 'linear',
    steps: Object.fromEntries(moments.map(({ style }, index) => {
      const [from, to] = [cuts[index]!, cuts[index + 1] ?? 1];
      const along = (one: number, two: number) => {
        const [start, end] = [between(one, two, from, from, from), between(one, two, to, to, to)];
        const share = (at: number) => round(end === start ? 0 : (at - start) / (end - start));
        return [share(between(one, two, from, from, to)), share(between(one, two, from, to, to))] as const;
      };
      const [xs, ys] = [along(x1!, x2!), along(y1!, y2)];
      const place = `${round(between(x1!, x2!, from, from, from) * 100)}%`;
      return [place, from === to ? style : { ...style, [OWN]: `cubic-bezier(${xs[0]}, ${ys[0]}, ${xs[1]}, ${ys[1]})` }];
    })),
  };
}

/** The point of a curve from 0 to 1 by `one` and `two`: on it where the three are the same, and else what a piece of it is drawn by. */
function between(one: number, two: number, u: number, v: number, w: number): number {
  const mix = (from: number, to: number, at: number) => from + (to - from) * at;
  const [a, b, c] = [mix(0, one, u), mix(one, two, u), mix(two, 1, u)];
  return mix(mix(a, b, v), mix(b, c, v), w);
}

function round(size: number): number {
  return Math.round(size * 10_000) / 10_000;
}
