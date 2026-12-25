/**
 * What all of an app's style files say together: a color set in one is mixed in another, and a grid gets its columns from
 * a third. It is found out first, and each file is then rewritten by it.
 */
import { parse, walk, type Rule } from 'css-tree';
import { gridByPart, namedGrids, type NamedGrid } from './css-areas.ts';
import { takesColorHere, variablesWithin } from './css-companions.ts';
import { cssNotes, type CssNotes } from './css-notes.ts';
import { needsSides } from './css-sides.ts';
import { COLOR_MIX, paintsOf, sameMix, valueOf, type Paint } from './css-values.ts';
import { HTML_TAGS } from '../shared/html-tags.ts';

/** What all of an app's CSS says together, which each file is rewritten by. */
export interface CssContext {
  readonly notes: CssNotes;
  /** What each variable is first set to, for the colors Lynx cannot mix. */
  readonly variables: ReadonlyMap<string, string>;
  /** Each `color-mix()` of variables, and the variable that has the color it gives (`setMixes`, `css-declarations.ts`). */
  readonly mixes: ReadonlyMap<string, string>;
  /** Whether each variable holds a color or an image, where that is sure. */
  readonly paints: ReadonlyMap<string, Paint>;
  /** Whether a style selects a tag, so classes have to be made to weigh more. */
  readonly stylesTags: boolean;
  /** Whether a style draws an outline at a distance, which is a shadow here (`outlineWithOffsetAsShadow`). */
  readonly rings: boolean;
  /** The font families that the app brings with it (`google-fonts.ts`). */
  readonly fonts: ReadonlySet<string>;
  /** What those need besides their weight: `, "opsz" 14` (`axesOf`, there too). */
  readonly axes: string;
  /** The variables that some `font-weight` takes its number from. */
  readonly weights: ReadonlySet<string>;
  /** The variables that some `color` or `text-transform` takes its value from. */
  readonly asked: ReadonlySet<string>;
  /** The grids that name their places, for an element whose grid is in another file (`css-areas.ts`). */
  readonly grids: readonly NamedGrid[];
  /**
   * Whether a style says where one element of a grid stands, `justify-self: end`, or where all do in a rule that does not
   * say it is for a grid, `.mine { justify-items: end }`.
   */
  readonly placesOwn: boolean;
  /** Whether a style has something stay as the page scrolls: `position: sticky` or `fixed`. */
  readonly stays: boolean;
}

/** What `files` have to know of each other. `fonts` are the families the app brings with it, and `axes` what those need. */
export function cssContext(files: readonly string[], fonts: readonly string[] = [], axes = ''): CssContext {
  const definitions = new Map<string, string[]>();
  const mixes = new Map<string, string>();
  const grids: NamedGrid[] = [];
  const weights: string[] = [];
  const asked: string[] = [];
  const notes = cssNotes();
  const rules: Rule[] = [];
  let stylesTags = false;
  let placesOwn = files.some((css) => /\b(?:align|justify|place)-self\b/.test(css));
  for (const css of files) {
    for (const [mix] of css.matchAll(COLOR_MIX)) {
      const written = sameMix(mix);
      if (written.includes('var(') && !mixes.has(written)) {
        mixes.set(written, `--aw-mix-${mixes.size}`);
      }
    }
    const ast = parse(css, { parseCustomProperty: false });
    if (/\bgrid-template/.test(css)) {
      gridByPart(ast);
      grids.push(...namedGrids(ast));
    }
    walk(ast, (node) => {
      if (node.type === 'Declaration' && node.property.startsWith('--')) {
        const values = definitions.get(node.property);
        if (values === undefined) {
          definitions.set(node.property, [valueOf(node).trim()]);
        } else {
          values.push(valueOf(node).trim());
        }
      }
      if (node.type === 'Declaration') {
        if (node.property === 'font-weight') {
          weights.push(valueOf(node));
        } else if (/^(?:color|text-transform)$/.test(node.property)) {
          asked.push(valueOf(node));
        } else if (notes.followsColor === undefined && takesColorHere(node.property, valueOf(node).trim())) {
          notes.followsColor = true;
        }
      }
      if (!placesOwn && node.type === 'Block') {
        const said = node.children.toArray().flatMap((one) => (one.type === 'Declaration' ? [one.property] : []));
        placesOwn = said.some((name) => /^(?:justify|place)-items$/.test(name)) && !said.includes('display');
      }
      stylesTags ||= node.type === 'TypeSelector' && HTML_TAGS.has(node.name);
      if (node.type === 'Rule') {
        rules.push(node);
      }
    });
  }
  if (needsSides(files, rules)) {
    notes.sides = true;
  }
  return {
    notes,
    variables: new Map([...definitions].map(([name, [first]]) => [name, first!])),
    mixes,
    paints: paintsOf(definitions),
    stylesTags,
    rings: files.some((css) => css.includes('outline-offset')),
    fonts: new Set(fonts),
    axes,
    weights: variablesWithin(weights, definitions),
    asked: variablesWithin(asked, definitions),
    grids,
    placesOwn,
    stays: files.some((css) => /\bposition\s*:\s*(?:fixed|(?:-webkit-)?sticky)\b/.test(css)),
  };
}
