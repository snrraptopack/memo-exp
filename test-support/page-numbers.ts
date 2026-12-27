/**
 * The HTML of a page with each number written whole and nothing a browser makes itself, so that a page
 * written as text and the same page as views compare equal (`wiki5/text.md`, "The numbers in the
 * HTML"). It reads the numbers from the string, apart from what the browser does with the parsed nodes
 * (`runtime/src/adoption.ts`, `wholeNumber`).
 */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
/** A region's two comments with their numbers, a slot's comment, and the number of an empty text. */
const MADE_BY_BROWSER = /(?:<!--\[[^>]*-->)?<!--(?:aw:g:[\s\S]*?|\/aw)-->|<!--aw:(?:value|list)-->|<!--\[[^>/]*\/-->/g;
const TOKENS = /<!--([\s\S]*?)-->|<(\/?)([a-z][^\s/>]*)(?:"[^"]*"|[^">])*>/gi;

export function wholeNumbers(html: string): string {
  const page = html.replace(MADE_BY_BROWSER, '');
  /** The region of each element open around the token, and the last number among the nodes in it. */
  const open: { base: string; last: string }[] = [{ base: '', last: '' }];
  let numbered: string | null = null;
  let raw: string | null = null;
  let end = 0;
  let out = '';
  for (const token of page.matchAll(TOKENS)) {
    const [written, comment, closes, name] = token;
    const tag = name?.toLowerCase();
    if (raw !== null && !(closes === '/' && tag === raw)) continue;
    raw = null;
    if (token.index !== end) numbered = null;
    out += page.slice(end, token.index);
    end = token.index + written.length;
    const around = open.at(-1)!;
    if (comment !== undefined) {
      const number = /^([[.])(\d[\da-z:]*)?((?:\.\d+)?)(\^?)$/.exec(comment);
      if (number === null || (number[1] === '[' && number[2] === undefined)) {
        out += written;
        continue;
      }
      const [, lead, id, root, wrapper] = number;
      if (id === undefined) numbered = nextRow(around.last);
      else if (lead === '[') numbered = id + root;
      else numbered = `${around.base}${id}${/[a-z]\d*$/.test(id) ? ':0' : ''}${root}`;
      around.last = numbered;
      out += `<!--[${numbered}${wrapper}-->`;
      continue;
    }
    out += written;
    if (closes === '/') {
      open.pop();
    } else if (!VOID.has(tag!)) {
      open.push({ base: numbered === null ? around.base : numbered.slice(0, numbered.lastIndexOf(':') + 1), last: '' });
      if (tag === 'script' || tag === 'style' || tag === 'textarea' || tag === 'title') raw = tag;
    }
    numbered = null;
  }
  return out + page.slice(end);
}

function nextRow(last: string): string {
  const [, before, row, after] = /^(.*r)(\d+)(v?:0)$/.exec(last)!;
  return `${before}${Number(row) + 1}${after}`;
}
