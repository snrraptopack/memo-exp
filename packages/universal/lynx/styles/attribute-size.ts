/**
 * The size an element's own `width="24" height="24"` give it, as on an `<svg>` and an `<img>`: as the variables their rule
 * in `initial-values.css` reads. A browser lets any CSS rule win over those attributes, and an inline style of their own
 * would win over every rule instead.
 */
export function attributeSize(attribute: (name: string) => string | null): string {
  return ['width', 'height'].map((side) => {
    const size = attribute(side)?.trim();
    if (size === undefined || size === '') {
      return '';
    }
    // A bare number is in pixels.
    return `--auwla-own-${side}: ${/^[\d.]+$/.test(size) ? `${size}px` : size}; `;
  }).join('');
}
