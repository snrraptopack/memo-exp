/**
 * What an `<svg>` and a `<g>` hand on to the shapes in them. Lynx does so with `fill`, `stroke`, the `stroke-width` and how much
 * these cover, and with nothing else: an icon with `stroke-linecap="round"` on its `<svg>`, as most sets of icons have it, had
 * blunt ends. So what else there is gets written on each shape.
 */
const NAMES = 'stroke-line(?:cap|join)|stroke-miterlimit|stroke-dash(?:array|offset)|(?:fill|clip)-rule|text-anchor';

/** Something that is no shape itself and says one of them. */
const HANDS_ON = new RegExp(`<(?!(?:path|rect|circle|ellipse|line|poly\\w+|t(?:ext|span))\\b)[\\w:-]+\\b[^>]*\\s(?:${NAMES})=`);

const SAID = new RegExp(`\\s(${NAMES})=(?:"([^"]*)"|'([^']*)')`, 'g');

const TAG = /<(\/?)([\w:-]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;

const SHAPE = /^(?:path|rect|circle|ellipse|line|polyline|polygon|text|tspan)$/;

/** The text of a drawing in which each shape says these itself. */
export function withHandedOn(text: string): string {
  if (!HANDS_ON.test(text)) {
    return text;
  }
  // What each element that is open hands on, the innermost at the end.
  const open: ReadonlyMap<string, string>[] = [new Map()];
  return text.replace(TAG, (whole, closes: string, tag: string, attributes: string, isEmpty: string) => {
    if (closes !== '') {
      open.pop();
      return whole;
    }
    const given = open.at(-1) ?? new Map<string, string>();
    const own = new Map([...attributes.matchAll(SAID)].map(([, name, one, other]) => [name!, one ?? other ?? '']));
    if (isEmpty === '') {
      open.push(own.size === 0 ? given : new Map([...given, ...own]));
    }
    if (given.size === 0 || !SHAPE.test(tag)) {
      return whole;
    }
    const added = [...given].filter(([name]) => !own.has(name)).map(([name, value]) => ` ${name}="${value}"`).join('');
    return `<${tag}${attributes}${added}${isEmpty}>`;
  });
}
