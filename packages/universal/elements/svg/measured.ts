/** How long the outline of a shape is and how much room it takes, as `path-measure.ts` finds it in the apps that ask. */

/** `x, y, width, height`. */
export type Box = readonly [x: number, y: number, width: number, height: number];

export interface MeasuredPath {
  readonly length: number;
  readonly box: Box;
  /** Where one is that has gone this far on it. */
  pointAt(distance: number): readonly [x: number, y: number];
}

type Measure = (tag: string, attributes: ReadonlyMap<string, string>) => MeasuredPath | undefined;

/** The outline of a shape. Undefined on the page of an app that asks for none, as for what has no outline. */
export let measuredPath: Measure = () => undefined;

export function measurePathsBy(measure: Measure): void {
  measuredPath = measure;
}
