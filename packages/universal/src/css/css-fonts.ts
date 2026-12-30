/**
 * `font` and `font-family`, as Lynx reads them.
 */
import type { CssNode, List } from 'css-tree';
import { declarationOf, valueOf } from './css-values.ts';

/** One word of a value: a text in quotes, a function with what is in it, a plain word, or a `,` or `/`. */
const VALUE_WORD = /"[^"]*"|'[^']*'|[\w-]*\((?:[^()]|\([^()]*\))*\)|[^\s"',/()]+|[,/]/g;

/** What says how large letters are. All before it in a `font` is their style and weight. */
const LETTER_SIZE = /^(?:[\d.]+(?:[a-z]+|%)|(?:var|calc|min|max|clamp)\(.*\)|(?:xx?-)?(?:small|large)|medium|smaller|larger)$/i;

/** Lynx has no `font`, and passes over it. So each of its parts is said by itself: `font: 700 2rem/1.1 Syne, serif`. */
export function fontByPart(declarations: List<CssNode>): void {
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration' || node.property !== 'font') {
      return;
    }
    const words = valueOf(node).match(VALUE_WORD) ?? [];
    const size = words.findIndex((word) => LETTER_SIZE.test(word));
    if (words.length > 1 && size !== -1) {
      const before = words.slice(0, size);
      const hasHeight = words[size + 1] === '/';
      const family = words.slice(size + (hasHeight ? 3 : 1));
      const parts: [string, string][] = [
        // What a `font` does not say, it sets back.
        ['font-style', before.find((word) => /^(?:italic|oblique)$/i.test(word)) ?? 'normal'],
        ['font-weight', before.find((word) => /^(?:bold|bolder|lighter|\d+)$/i.test(word)) ?? 'normal'],
        ['font-size', words[size]!],
        ...(hasHeight ? [['line-height', words[size + 2]!] as [string, string]] : []),
        ['font-family', family.join(' ').replaceAll(' ,', ',')],
      ];
      parts.forEach((part) => declarations.insert(declarations.createItem(declarationOf(part)), item));
      declarations.remove(item);
    } else if (/^(?:inherit|unset)$/.test(valueOf(node))) {
      // Letters are as those around them anyway.
      declarations.remove(item);
    }
  });
}

/**
 * Name font families as Lynx reads them.
 *
 * - `font-family: inherit` goes: Lynx looks for a font of that name. Without it the element has the font around it.
 * - Of a list that begins with a font the app brings, only that one stays. The rest is for a browser that could not load
 *   it, and a text field on the desktop takes a whole list for the name of one font.
 */
export function sayFamilies(declarations: List<CssNode>, fonts: ReadonlySet<string>): void {
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration' || (node.property !== 'font-family' && !node.property.startsWith('--'))) {
      return;
    }
    const value = valueOf(node).trim();
    if (node.property === 'font-family' && /^(?:inherit|unset)$/.test(value)) {
      declarations.remove(item);
      return;
    }
    const first = /^(["']?)([^"',()]+)\1\s*,/.exec(value)?.[2]?.trim();
    if (first !== undefined && fonts.has(first)) {
      declarations.replace(item, declarations.createItem(declarationOf([node.property, `"${first}"`])));
      return;
    }
    const [, sort] = /(?:^|,)\s*(serif|monospace|cursive|fantasy)$/.exec(value) ?? [];
    if (sort !== undefined && (node.property === 'font-family' || value.includes(','))) {
      declarations.replace(item, declarations.createItem(declarationOf([node.property, `${value}, ${FOR_A_SORT[sort]!}`])));
    }
  });
}

/** The fonts of a sort by their names. A phone knows the sort (`AppFonts.java`), and the desktop's Lynx only names. */
const FOR_A_SORT: Readonly<Record<string, string>> = {
  serif: '"Times New Roman", "Liberation Serif"',
  monospace: 'Consolas, Menlo, "Liberation Mono", "Courier New"',
  cursive: '"Comic Sans MS"',
  fantasy: 'Impact',
};
