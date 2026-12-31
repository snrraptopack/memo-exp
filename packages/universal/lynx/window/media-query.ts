/**
 * What a media query asks, and whether that is so now: `(min-width: 600px) and (hover: hover)`, `not print`.
 *
 * https://drafts.csswg.org/mediaqueries/#mq-syntax
 */
import { isPhone, pixelRatio } from '../platform';
import { deviceNow, windowSize } from './device';

type Check = () => boolean;

/** `600px`, or `40em` and `40rem`, whose size in a query is always the browser's 16 pixels. `16/9`, and `2dppx`. */
function numberOf(text: string): number {
  const [, over, under] = /^([\d.]+)\s*\/\s*([\d.]+)$/.exec(text) ?? [];
  if (over !== undefined) {
    return Number(over) / Number(under);
  }
  return Number.parseFloat(text) * (/^[\d.]+r?em$/.test(text) ? 16 : /dpi$/.test(text) ? 1 / 96 : 1);
}

/** What has a size, which a query may compare. */
const SIZES: Readonly<Record<string, (of: Size) => number>> = {
  width: ({ width }) => width,
  height: ({ height }) => height,
  'inline-size': ({ width }) => width,
  'block-size': ({ height }) => height,
  'device-width': () => windowSize().width,
  'device-height': () => windowSize().height,
  'aspect-ratio': ({ width, height }) => width / height,
  resolution: pixelRatio,
};

interface Size {
  readonly width: number;
  readonly height: number;
}

/** What is one of a few words. */
const WORDS: Readonly<Record<string, (of: Size) => string>> = {
  'prefers-color-scheme': () => (deviceNow().dark ? 'dark' : 'light'),
  orientation: ({ width, height }) => (width > height ? 'landscape' : 'portrait'),
  // A finger does not hover, and is not as fine as a mouse.
  hover: () => (isPhone() ? 'none' : 'hover'),
  'any-hover': () => (isPhone() ? 'none' : 'hover'),
  pointer: () => (isPhone() ? 'coarse' : 'fine'),
  'any-pointer': () => (isPhone() ? 'coarse' : 'fine'),
  'prefers-reduced-motion': () => (deviceNow().reducedMotion ? 'reduce' : 'no-preference'),
  'prefers-reduced-transparency': () => 'no-preference',
  'prefers-contrast': () => 'no-preference',
  'forced-colors': () => 'none',
  'inverted-colors': () => 'none',
  'display-mode': () => deviceNow().displayMode ?? 'standalone',
  'display-state': () => deviceNow().displayState ?? 'normal',
  scripting: () => 'enabled',
  update: () => 'fast',
  'color-gamut': () => 'srgb',
};

function holds(left: number, by: string, right: number): boolean {
  switch (by) {
    case '>=': return left >= right;
    case '<=': return left <= right;
    case '>': return left > right;
    case '<': return left < right;
    default: return left === right;
  }
}

const NUMBER = String.raw`[\d.]+(?:px|r?em|dppx|dpi|x)?(?:\s*/\s*[\d.]+)?`;
const RANGE = new RegExp(String.raw`^(?:(${NUMBER})\s*(<=|>=|<|>|=)\s*)?([a-z-]+)(?:\s*(<=|>=|<|>|=)\s*(${NUMBER}))?$`);
const TURNED: Readonly<Record<string, string>> = { '<=': '>=', '>=': '<=', '<': '>', '>': '<', '=': '=' };

/** One condition, without its brackets. Null for one that is not known. */
function readCondition(text: string, of: Size | undefined): Check | null {
  const now = () => of ?? windowSize();
  const [, said, value] = /^([a-z-]+)\s*:\s*(.+)$/.exec(text) ?? [];
  if (said !== undefined) {
    const [, limit, name] = /^(min-|max-)?(.+)$/.exec(said)!;
    const size = SIZES[name!];
    if (size !== undefined) {
      const number = numberOf(value!);
      return () => holds(size(now()), limit === 'min-' ? '>=' : limit === 'max-' ? '<=' : '=', number);
    }
    const word = WORDS[said];
    return word === undefined ? null : () => word(now()) === value;
  }
  const [, low, lowBy, name, highBy, high] = RANGE.exec(text) ?? [];
  if (name === undefined) {
    return null;
  }
  const size = SIZES[name];
  if (low === undefined && high === undefined) {
    // `(hover)`: whether there is any of it.
    const word = WORDS[name];
    return size !== undefined ? () => size(now()) > 0 : word === undefined ? null : () => !/^(?:none|no-preference)$/.test(word(now()));
  }
  return size === undefined ? null : () => (
    (low === undefined || holds(size(now()), TURNED[lowBy!]!, numberOf(low))) && (high === undefined || holds(size(now()), highBy!, numberOf(high)))
  );
}

/** `text` at the words `and`, `or` or `,` that stand in no brackets. */
function partsAt(text: string, separator: RegExp): string[] {
  const parts = [''];
  let depth = 0;
  for (const piece of text.split(/(\s+(?:and|or)\s+|[(),])/)) {
    if (depth === 0 && separator.test(piece)) {
      parts.push('');
      continue;
    }
    depth += piece === '(' ? 1 : piece === ')' ? -1 : 0;
    parts[parts.length - 1] += piece;
  }
  return parts.map((part) => part.trim());
}

/** What `query` asks, in small letters: of the window, or of a box of the size `of`. Null for one with something that is not known. */
export function readQuery(query: string, of?: Size): Check | null {
  const text = query.trim();
  for (const [separator, isEvery] of [[/^,$/, false], [/^\s+or\s+$/, false], [/^\s+and\s+$/, true]] as const) {
    const parts = partsAt(text, separator);
    if (parts.length > 1) {
      const checks = parts.map((part) => readQuery(part, of));
      // In a list, one that is not known is never so, and says nothing of the others.
      return checks.includes(null) && !(separator.test(',') && checks.some((check) => check !== null)) ? null
        : () => (isEvery ? checks.every((check) => check!()) : checks.some((check) => check?.() === true));
    }
    const [, turned] = /^not\s+(.+)$/.exec(text) ?? [];
    if (!separator.test(',') && turned !== undefined) {
      break;
    }
  }
  const [, turned] = /^not\s+(.+)$/.exec(text) ?? [];
  if (turned !== undefined) {
    const check = readQuery(turned, of);
    return check === null ? null : () => !check();
  }
  const [, media] = /^(?:only\s+)?([a-z]+)$/.exec(text) ?? [];
  if (media !== undefined) {
    return () => media === 'screen' || media === 'all';
  }
  const [, inside] = /^\((.*)\)$/s.exec(text) ?? [];
  if (inside === undefined) {
    return text === '' ? () => true : null;
  }
  return inside.includes('(') || /^not\s/.test(inside) ? readQuery(inside, of) : readCondition(inside.trim(), of);
}
