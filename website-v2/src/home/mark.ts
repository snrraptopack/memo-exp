// Horizontal sections through the two paths in public/mark.svg, in its
// 42 × 36 coordinate system. Each strand keeps one spot on the finished A.
export function markPoint(t: number, u: number) {
  if (t < .36) {
    const y = 34 - 32.6 * t / .36;
    const left = y >= 3 ? (34 - y) * 16 / 31 : 18.7 - Math.sqrt(9 - (y - 4.4) ** 2);
    const right = 8.1 + (34 - y) * 16.7 / 32.6;
    return { x: left + u * (right - left), y };
  }

  // Widen the second stroke downwards, preserving the cutout in its foot.
  const fraction = (t - .36) / .64;
  const row = (Math.sqrt(fraction + .04) - .2) / (Math.sqrt(1.04) - .2);
  const y = 5.2 + 28.8 * row;
  const left = 26.8 - 14.8 * row;
  const right = 26.8 + 15.2 * row;
  if (y <= 21.3) return { x: left + u * (right - left), y };

  const innerLeft = y < 25.6 ? 26.8 - (y - 21.3) * 2.2 / 4.3 : 24.6 + (y - 25.6) / 2;
  const innerRight = 26.8 + (y - 21.3) * 6.3 / 12.7;
  const width = innerLeft - left + right - innerRight;
  const x = left + u * width;
  return { x: x < innerLeft ? x : x + innerRight - innerLeft, y };
}
