/**
 * The styles that an SVG file brings itself: `<style>.a { fill: teal }</style>`, as drawing programs write them, and the
 * `style` of a shape. Lynx's drawing library knows no rules. A file with some showed nothing at all.
 *
 * So what they say of each shape is written on it as attributes, in Lynx's words (`drawing-styles.ts`), which says what those
 * are. Nothing of the page reaches into a file: its color is black, as in a browser, and its words have the browser's own font.
 *
 * Not there: a rule in an `@media`, one that moves something (`@keyframes`), and one for a state or for an attribute.
 */
import { isForDrawing, isForShapesToo, isForWords, isTiming } from '../../src/shared/drawings';
import { attributesIn, tagPattern, writtenAttributes } from './written-tags';

/** An element as a selector looks at it. */
interface Place {
  readonly name: string;
  readonly id: string | undefined;
  readonly classes: readonly string[];
  /** The `color` that `currentColor` is in it. */
  readonly color: string;
}

/** One step of a selector: `rect.high`. */
interface Step {
  readonly name: string | undefined;
  readonly ids: readonly string[];
  readonly classes: readonly string[];
  readonly isRoot: boolean;
  /** Whether it is right in the step before it, `g > rect`, and not only somewhere in it. */
  readonly isChild: boolean;
}

interface Rule {
  readonly steps: readonly Step[];
  readonly weight: number;
  readonly said: readonly (readonly [name: string, value: string, isImportant: boolean])[];
}

const NAME = '[^\\s.#:>+~*\\[\\\\]+';
const STEP = new RegExp(`^(${NAME}|\\*)?((?:[.#]${NAME}|:root)*)$`);

/** Undefined for one that says something else than names, which counts for nothing. */
function stepsOf(selector: string): Step[] | undefined {
  const steps: Step[] = [];
  let isChild = false;
  for (const word of selector.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/)) {
    if (word === '>') {
      isChild = true;
      continue;
    }
    const [whole, name, more = ''] = STEP.exec(word) ?? [];
    if (whole === undefined || whole === '') {
      return undefined;
    }
    const named = (mark: string) => more.split(/(?=[.#:])/).filter((part) => part.startsWith(mark)).map((part) => part.slice(1));
    steps.push({ name: name === '*' ? undefined : name, ids: named('#'), classes: named('.'), isRoot: more.includes(':root'), isChild });
    isChild = false;
  }
  return steps;
}

function rulesIn(css: string): Rule[] {
  const rules: Rule[] = [];
  const plain = css.replace(/<!\[CDATA\[|\]\]>|\/\*[^]*?\*\//g, '').replace(/@[^{;]*(?:;|\{(?:[^{}]*\{[^{}]*\})*[^{}]*\})/g, '');
  for (const [, selectors, inside] of plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const said = [...inside!.matchAll(/(?:^|;)\s*([a-z][\w-]*)\s*:\s*([^;]+)/gi)].flatMap(([, name, value]) => {
      const isKnown = !isTiming(name!) && (isForDrawing(name!) || isForShapesToo(name!) || isForWords(name!));
      return isKnown ? [[name!, value!.replace(/!\s*important\s*$/i, '').trim().replace(/url\(\s*(["'])(.*?)\1\s*\)/, 'url($2)').replaceAll('"', '&quot;'), /!\s*important\s*$/i.test(value!)] as const] : [];
    });
    for (const selector of said.length === 0 ? [] : selectors!.split(',')) {
      const steps = stepsOf(selector);
      if (steps !== undefined) {
        const weight = steps.reduce((sum, { name, ids, classes, isRoot }) => sum + ids.length * 1e6 + (classes.length + (isRoot ? 1 : 0)) * 1e3 + (name === undefined ? 0 : 1), 0);
        rules.push({ steps, weight, said });
      }
    }
  }
  // Of two that weigh the same, the later one counts.
  return rules.sort((one, other) => one.weight - other.weight);
}

function fits({ name, ids, classes, isRoot }: Step, places: readonly Place[], at: number): boolean {
  const place = places[at]!;
  return (name === undefined || name === place.name) && (!isRoot || at === 0)
    && ids.every((id) => id === place.id) && classes.every((one) => place.classes.includes(one));
}

/** Whether the steps up to the one at `step` lead to the element at `at`, of `places` from the outermost on. */
function leadsTo(steps: readonly Step[], places: readonly Place[], step = steps.length - 1, at = places.length - 1): boolean {
  if (!fits(steps[step]!, places, at)) {
    return false;
  }
  if (step === 0) {
    return true;
  }
  const farthest = steps[step]!.isChild ? at - 1 : 0;
  for (let around = at - 1; around >= Math.max(farthest, 0); around--) {
    if (leadsTo(steps, places, step - 1, around)) {
      return true;
    }
  }
  return false;
}

const STYLE = /<style\b[^>]*>([^]*?)<\/style>/g;

/** Says the attributes of a shape as Lynx reads them. `isPlaced` is whether a style says where it is. */
export type SayForLynx = (name: string, attributes: Map<string, string>, color: string, isPlaced: boolean) => void;

/** The text of a file, with all that its styles say as attributes. */
export function withOwnStyles(text: string, say: SayForLynx): string {
  const css: string[] = [];
  const shapes = text.replace(/<!--[^]*?-->/g, '').replace(STYLE, (_whole, inside: string) => {
    css.push(inside);
    return '';
  });
  const rules = rulesIn(css.join('\n'));
  const open: Place[] = [];
  let drawn = '';
  let from = 0;
  /** How many elements are around the one that is hidden, with all that is in it. */
  let hiddenIn: number | undefined;

  const tags = tagPattern();
  for (let tag = tags.exec(shapes); tag !== null; tag = tags.exec(shapes)) {
    const [mark, closes, name, written = '', isEmpty] = tag;
    const end = tag.index + mark.length;
    if (closes !== '') {
      open.pop();
      if (open.length === hiddenIn) {
        hiddenIn = undefined;
        from = end;
      }
      continue;
    }

    const attributes = attributesIn(written.replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/, ''));
    const own = attributesIn(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/.exec(written)?.[0] ?? '');
    open.push({ name: name!, id: attributes.get('id'), classes: attributes.get('class')?.trim().split(/\s+/) ?? [], color: '' });
    const said = rules.filter(({ steps }) => leadsTo(steps, open)).flatMap((rule) => rule.said);
    let isPlaced = false;
    const take = (property: string, value: string) => {
      isPlaced ||= property.startsWith('transform');
      attributes.set(property, value);
    };
    said.forEach(([property, value, isImportant]) => { if (!isImportant) take(property, value); });
    own.forEach((value, property) => take(property, value));
    said.forEach(([property, value, isImportant]) => { if (isImportant) take(property, value); });

    const around = open.at(-2);
    const color = attributes.get('color');
    const here = color === undefined || /^(?:currentcolor|inherit)$/i.test(color) ? around?.color ?? 'black' : color;
    open[open.length - 1] = { ...open.at(-1)!, color: here };
    const isHidden = attributes.get('display') === 'none' || /^(?:hidden|collapse)$/.test(attributes.get('visibility') ?? '');
    if (hiddenIn === undefined) {
      drawn += shapes.slice(from, tag.index);
      from = end;
      if (!isHidden) {
        ['class', 'color', 'display', 'visibility'].forEach((property) => attributes.delete(property));
        if (around === undefined) {
          // It fills the box of the `<img>`, whatever its `style` says.
          ['width', 'height'].forEach((side) => attributes.delete(side));
          attributes.set('fill', attributes.get('fill') ?? 'black');
          if (shapes.includes('<text')) {
            attributes.set('font-family', attributes.get('font-family') ?? 'serif');
          }
        }
        say(name!, attributes, here, isPlaced);
        drawn += `<${name}${writtenAttributes(attributes)}${isEmpty}>`;
      } else if (isEmpty === '') {
        hiddenIn = open.length - 1;
      }
    }
    if (isEmpty !== '') {
      open.pop();
    }
  }
  return drawn + (hiddenIn === undefined ? shapes.slice(from) : '');
}
