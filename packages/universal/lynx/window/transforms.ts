/**
 * What a `transform` does to a place: `translate(10px, 5px) rotate(90deg)` as the six numbers of a matrix, the way a
 * browser gives it.
 */

/** `matrix(a, b, c, d, e, f)`. */
export type Matrix = readonly [number, number, number, number, number, number];

const UNMOVED: Matrix = [1, 0, 0, 1, 0, 0];

/** How many of each unit of an angle make a full turn. */
const TURNS: Readonly<Record<string, number>> = { deg: 360, grad: 400, rad: 2 * Math.PI, turn: 1 };

const FUNCTION = /([a-zA-Z0-9]+)\(([^()]*)\)/g;

function multiply(first: Matrix, second: Matrix): Matrix {
  const [a, b, c, d, e, f] = first;
  const [g, h, i, j, k, l] = second;
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

/** An angle in radians. NaN for what is none. */
function angle(text = '0'): number {
  const [, number, unit] = /^([-+.\de]+)([a-z]*)$/.exec(text) ?? [];
  const turn = unit === '' ? 360 : TURNS[unit ?? 'none'];
  return turn === undefined ? NaN : (Number(number) / turn) * 2 * Math.PI;
}

/** A length in pixels, a percentage being one of `whole`. NaN for another unit, which only Lynx works out. */
function length(text: string | undefined, whole: number): number {
  const [, number, unit] = /^([-+.\de]+)(px|%|)$/.exec(text ?? '0') ?? [];
  return unit === '%' ? (Number(number) / 100) * whole : Number(number ?? NaN);
}

/** What one function does. Undefined for one that turns a box out of the page, such as `rotateY`. */
function matrixOf(name: string, values: readonly string[], width: number, height: number): Matrix | undefined {
  const [x, y] = values;
  const scale = (text: string | undefined) => (text?.endsWith('%') === true ? parseFloat(text) / 100 : Number(text));
  switch (name) {
    case 'matrix': return values.length === 6 ? values.map(Number) as unknown as Matrix : undefined;
    case 'matrix3d': {
      // Where it puts what is flat on the page.
      const at = values.map(Number);
      return at.length === 16 ? [at[0]!, at[1]!, at[4]!, at[5]!, at[12]!, at[13]!] : undefined;
    }
    case 'translate':
    case 'translate3d': return [1, 0, 0, 1, length(x, width), length(y, height)];
    case 'translateX': return [1, 0, 0, 1, length(x, width), 0];
    case 'translateY': return [1, 0, 0, 1, 0, length(x, height)];
    case 'translateZ': return UNMOVED;
    case 'scale':
    case 'scale3d': return [scale(x), 0, 0, scale(y ?? x), 0, 0];
    case 'scaleX': return [scale(x), 0, 0, 1, 0, 0];
    case 'scaleY': return [1, 0, 0, scale(x), 0, 0];
    case 'rotate':
    case 'rotateZ': {
      const [cos, sin] = [Math.cos(angle(x)), Math.sin(angle(x))];
      return [cos, sin, -sin, cos, 0, 0];
    }
    case 'skew': return [1, Math.tan(angle(y)), Math.tan(angle(x)), 1, 0, 0];
    case 'skewX': return [1, 0, Math.tan(angle(x)), 1, 0, 0];
    case 'skewY': return [1, Math.tan(angle(x)), 0, 1, 0, 0];
    default: return undefined;
  }
}

/** `transform` as a matrix, for a box of this size. Undefined for one that only Lynx can work out. */
export function readTransform(transform: string, width: number, height: number): Matrix | undefined {
  let matrix = UNMOVED;
  if (transform.trim() === 'none') {
    return matrix;
  }
  if (transform.replace(FUNCTION, '').trim() !== '') {
    // `inherit`, or a mistake.
    return undefined;
  }
  for (const [, name, values] of transform.matchAll(FUNCTION)) {
    const next = matrixOf(name!, values!.split(',').map((value) => value.trim()), width, height);
    if (next === undefined || next.some(Number.isNaN)) {
      return undefined;
    }
    matrix = multiply(matrix, next);
  }
  return matrix;
}

/** Where each word of a `transform-origin` is, of a whole of 100%. */
const PLACES: Readonly<Record<string, string>> = { left: '0%', top: '0%', center: '50%', right: '100%', bottom: '100%' };

/**
 * The point that a box of this size turns and grows about, from its corner in pixels. Undefined for one in another unit,
 * which only Lynx works out.
 */
export function readOrigin(origin: string, width: number, height: number): readonly [number, number] | undefined {
  let [across = 'center', down = 'center'] = origin.trim().split(/\s+/).filter((word) => word !== '');
  if (/^(?:top|bottom)$/.test(across) || /^(?:left|right)$/.test(down)) {
    // Words may come in either order.
    [across, down] = [down, across];
  }
  const [x, y] = [length(PLACES[across] ?? across, width), length(PLACES[down] ?? down, height)];
  return Number.isNaN(x) || Number.isNaN(y) ? undefined : [x, y];
}

/** As a browser writes it: `matrix(0, 1, -1, 0, 10, 5)`. Rounded, as a quarter turn has a cosine of 6e-17. */
export function writeMatrix(matrix: Matrix): string {
  return `matrix(${matrix.map((value) => Math.round(value * 1e6) / 1e6 + 0).join(', ')})`;
}

export interface Rectangle {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** What is around `box` once `matrix` has moved it about the point `x`, `y`. */
export function moved({ left, top, width, height }: Rectangle, [a, b, c, d, e, f]: Matrix, x: number, y: number): Rectangle {
  const corners = [[left, top], [left + width, top], [left, top + height], [left + width, top + height]] as const;
  const across = corners.map(([px, py]) => x + a * (px - x) + c * (py - y) + e);
  const down = corners.map(([px, py]) => y + b * (px - x) + d * (py - y) + f);
  const [newLeft, newTop] = [Math.min(...across), Math.min(...down)];
  return { left: newLeft, top: newTop, width: Math.max(...across) - newLeft, height: Math.max(...down) - newTop };
}
