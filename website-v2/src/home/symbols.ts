export const forms = [
  { icon: 'knot', label: 'Woven knot' },
  { icon: 'code', label: 'Source code' },
  { icon: 'bolt', label: 'Reactive update' },
  { icon: 'mark', label: 'Auwla' },
];

// Sample across the width of each stroke with u. Order the three strokes
// from left to right so the pulse travels through the source symbol.
export function codePoint(t: number, u: number) {
  if (t >= .33 && t < .67) {
    const y = ((t - .33) / .34 - .5) * .98;
    return { x: y * .28 + (u - .5) * .16, y };
  }

  const side = t < .33 ? -1 : 1;
  const row = (side < 0 ? t : 1 - t) / .33 * 2 - 1;
  const corner = Math.abs(row);
  const x = .77 - .34 * corner - .19 * u * (1 - .5 * corner);
  return { x: side * x, y: row * (.365 - .095 * u) };
}

// Two opposing tapered strokes meet at the horizontal fold of the bolt.
export function boltPoint(t: number, u: number) {
  const side = t < .5 ? 1 : -1;
  const row = 1 - 2 * Math.min(t, 1 - t);
  const x = -.4 + .44 * u;
  return { x: side * (x + (.195 - x) * row), y: side * (.615 * row - .065) };
}
