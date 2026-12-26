/** A style's value taken apart: by its commas, or by its spaces. */

/** The parts of `value` that `separator` keeps apart, with what is in brackets or in quotes left whole. */
export function partsBy(separator: RegExp, value: string): string[] {
  const parts = [''];
  let depth = 0;
  let quote: string | undefined;
  for (const letter of value) {
    if (quote === undefined && depth === 0 && separator.test(letter)) {
      parts.push('');
      continue;
    }
    if (letter === '"' || letter === "'") {
      quote = quote === undefined ? letter : quote === letter ? undefined : quote;
    } else if (quote === undefined) {
      depth += letter === '(' ? 1 : letter === ')' ? -1 : 0;
    }
    parts[parts.length - 1] += letter;
  }
  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

export function commaParts(value: string): string[] {
  return partsBy(/,/, value);
}

/** The parts of a value that spaces keep apart, with what is in brackets left whole. */
export function words(value: string): string[] {
  // `css-tree`'s `generate()` can omit spaces after `)` (e.g. `calc(…)0`) or before a signed
  // second length/percentage (e.g. `translate: 0 -50%` → `0-50%`), or behind a percentage (`-50% 0` → `-50%0`).
  // Split outside parentheses only.
  const spaced = value.trim()
    .replace(/\)(?=[^\s),/])/g, ') ')
    .replace(/\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|(\d|%|(?:px|em|rem|vw|vh|dvh|svh|lvh|vmin|vmax|ch|ex|cm|mm|in|pt|pc))(?=-\d|-\.\d)|(?<=%)(?=[.\d])/g, (match, unit?: string) => (
      match === '' ? ' ' : unit === undefined ? match : `${unit} `
    ));
  return partsBy(/\s/, spaced);
}
