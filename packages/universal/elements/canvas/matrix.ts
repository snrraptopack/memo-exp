/** What `translate`, `scale`, `rotate` and `transform` make of a canvas's coordinates. */

/** `[a, b, c, d, e, f]`, as `setTransform` takes them: x' = ax + cy + e, y' = bx + dy + f. */
export type Matrix = readonly [number, number, number, number, number, number];

export const UNCHANGED: Matrix = [1, 0, 0, 1, 0, 0];

/** `inner` seen through `outer`: a point goes through `inner` first. */
export function combined(outer: Matrix, inner: Matrix): Matrix {
  const [a, b, c, d, e, f] = outer;
  const [ia, ib, ic, id, ie, jf] = inner;
  return [
    a * ia + c * ib,
    b * ia + d * ib,
    a * ic + c * id,
    b * ic + d * id,
    a * ie + c * jf + e,
    b * ie + d * jf + f,
  ];
}

/** The matrix that undoes `matrix`, or undefined for one that leaves nothing to see, such as `scale(0, 1)`. */
export function undoing(matrix: Matrix): Matrix | undefined {
  const [a, b, c, d, e, f] = matrix;
  const area = a * d - b * c;
  if (area === 0 || !Number.isFinite(area)) {
    return undefined;
  }
  return [d / area, -b / area, -c / area, a / area, (c * f - d * e) / area, (b * e - a * f) / area];
}

/** Where `matrix` puts a point. */
export function placed(matrix: Matrix, x: number, y: number): readonly [number, number] {
  const [a, b, c, d, e, f] = matrix;
  return [a * x + c * y + e, b * x + d * y + f];
}

export function isUnchanged(matrix: Matrix): boolean {
  return matrix === UNCHANGED || matrix.every((value, index) => value === UNCHANGED[index]);
}

/** How much longer a line is through `matrix`, on the whole. */
export function scaleOf([a, b, c, d]: Matrix): number {
  return Math.sqrt(Math.abs(a * d - b * c));
}
