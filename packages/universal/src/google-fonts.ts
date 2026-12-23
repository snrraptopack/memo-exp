/**
 * The Google Fonts an app links to, brought into its native build.
 *
 * A browser follows the `<link>` in `index.html`, or an `@import` in the CSS. A native page has neither, so the build
 * reads the same address, gets the fonts itself, and puts them in the app: they are there without a network, and from
 * the first frame on.
 *
 * Lynx takes one file for a family, and makes its bold and its italic from that by itself. So of each family only the
 * regular one goes in, which also keeps the app small. The files are kept in `node_modules/.cache/auwla-fonts`, so
 * only the first build with a font asks Google for it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** An address that asks for fonts: `https://fonts.googleapis.com/css2?family=Syne:wght@600&family=Fraunces`. */
const FONT_ADDRESS = /https:\/\/fonts\.googleapis\.com\/css2?\?[^"'\s)<>]+/g;

/** How long to wait for Google, in milliseconds. */
const PATIENCE = 15_000;

/** The families that `texts`, an app's `index.html` and its CSS, ask Google for, each once. */
export function linkedFamilies(texts: readonly string[]): string[] {
  const families = new Set<string>();
  for (const text of texts) {
    for (const [address] of text.matchAll(FONT_ADDRESS)) {
      const { searchParams } = new URL(address.replaceAll('&amp;', '&'));
      // The newer address has a `family` for each, the older one all of them in one, with a `|` between.
      for (const asked of searchParams.getAll('family').flatMap((value) => value.split('|'))) {
        const name = asked.split(':')[0]!.trim();
        if (name !== '') {
          families.add(name);
        }
      }
    }
  }
  return [...families];
}

/** The fonts this command has asked for already: `--watch` builds again on each save, and does not wait for one twice. */
const known = new Map<string, Promise<string>>();

/**
 * The CSS with the fonts of `families` in it, for a project in `root`. A font that cannot be had is left out with a
 * warning, and its text is shown in the next font of its `font-family`: a build must work without a network too.
 */
export async function fontStyles(families: readonly string[], root: string, get: typeof fetch = fetch): Promise<string> {
  const cache = join(root, 'node_modules', '.cache', 'auwla-fonts');
  const rules = await Promise.all(families.map((family) => {
    const key = join(cache, family);
    const rule = known.get(key) ?? fontRule(family, cache, get);
    known.set(key, rule);
    return rule;
  }));
  return rules.filter((rule) => rule !== '').join('\n');
}

/** The families whose fonts are in `styles`, as `fontStyles` wrote them. */
export function familiesIn(styles: string): string[] {
  return [...styles.matchAll(/@font-face\{font-family:"([^"]+)"/g)].map(([, family]) => family!);
}

/** The `@font-face` of one family, or nothing when its font cannot be had. */
async function fontRule(family: string, cache: string, get: typeof fetch): Promise<string> {
  try {
    const font = await fontFile(family, cache, get);
    return `@font-face{font-family:"${family}";src:url(data:font/ttf;base64,${font.toString('base64')}) format("truetype")}`;
  } catch (error) {
    console.warn(`auwla: the font "${family}" could not be had from Google Fonts, so the app shows the next one of its \`font-family\`. ${error instanceof Error ? error.message : String(error)}`);
    return '';
  }
}

/** The file of a family's regular font: the one kept from an earlier build, or Google's. */
async function fontFile(family: string, cache: string, get: typeof fetch): Promise<Buffer> {
  const kept = join(cache, `${family.replace(/[^\w-]+/g, '-')}.ttf`);
  if (existsSync(kept)) {
    return readFileSync(kept);
  }

  const read = async (address: string): Promise<Response> => {
    const answer = await get(address, {
      signal: AbortSignal.timeout(PATIENCE),
      // Google looks at who asks. A browser gets a format that Lynx cannot read, and a plain tool gets TrueType.
      headers: { 'user-agent': 'auwla' },
    });
    if (!answer.ok) {
      throw new Error(`${address} answered with ${answer.status}.`);
    }
    return answer;
  };
  const css = await (await read(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}`)).text();
  const file = /url\((https:\/\/[^)]+\.ttf)\)/.exec(css)?.[1];
  if (file === undefined) {
    throw new Error('Its styles name no TrueType file.');
  }

  const font = Buffer.from(await (await read(file)).arrayBuffer());
  mkdirSync(cache, { recursive: true });
  writeFileSync(kept, font);
  return font;
}

/** The CSS with the fonts that the project in `root` links to in its `index.html`, or in `styles`. */
export async function projectFontStyles(root: string, styles: readonly string[] = []): Promise<string> {
  const page = join(root, 'index.html');
  return await fontStyles(linkedFamilies([...(existsSync(page) ? [readFileSync(page, 'utf8')] : []), ...styles]), root);
}
