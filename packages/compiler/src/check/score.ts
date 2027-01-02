/**
 * The speed score of a page, 0 to 100, worked out as Lighthouse does for a phone: each measure gets its own score on a
 * curve, and they are added up by weight. Lighthouse also counts its Speed Index, which needs a film of the page. It is
 * left out here, and the other weights share its tenth.
 */

/** What the browser measured of a page. Times are in milliseconds, from the click that opens it. */
export interface PageSpeed {
  /** The first text or picture is there. */
  readonly firstPaint: number;
  /** The largest text or picture of the first screen is there. */
  readonly largestPaint: number;
  /** How long the page could not answer: of each piece of work, what is over 50 ms. */
  readonly blocked: number;
  /** How much of the screen moved by itself, as a share of it (Chrome's layout shift). */
  readonly moved: number;
}

interface Curve {
  /** The value that gets 90 points. */
  readonly good: number;
  /** The value that gets 50 points. */
  readonly half: number;
  readonly weight: number;
}

const CURVES: Readonly<Record<keyof PageSpeed, Curve>> = {
  firstPaint: { good: 1800, half: 3000, weight: 10 },
  largestPaint: { good: 2500, half: 4000, weight: 25 },
  blocked: { good: 200, half: 600, weight: 30 },
  moved: { good: 0.1, half: 0.25, weight: 25 },
};

/** How far from the middle of a bell curve 90 % of it lies, where the curve is written with `erfc`. */
const NINETY_PERCENT = 0.9061938024368232;

/** The points of one measure, 0 to 1. */
export function pointsFor(measure: keyof PageSpeed, value: number): number {
  const { good, half } = CURVES[measure];

  if (value <= 0) return 1;

  const distance = Math.log(value / half) / Math.log(half / good);
  const points = errorFunctionRest(distance * NINETY_PERCENT) / 2;
  return Math.min(1, Math.max(0, points));
}

/** The whole score of a page, 0 to 100. */
export function scoreOf(speed: PageSpeed): number {
  let sum = 0;
  let weights = 0;

  for (const measure of Object.keys(CURVES) as (keyof PageSpeed)[]) {
    sum += pointsFor(measure, speed[measure]) * CURVES[measure].weight;
    weights += CURVES[measure].weight;
  }

  return Math.round((sum / weights) * 100);
}

/** `erfc(x)`, by Abramowitz and Stegun's formula 7.1.26, which is right to six digits. */
function errorFunctionRest(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const series = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const rest = series * Math.exp(-x * x);
  return x >= 0 ? rest : 2 - rest;
}
