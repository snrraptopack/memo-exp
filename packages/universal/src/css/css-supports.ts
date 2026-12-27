/**
 * `@supports`, which asks whether a style is known before it is used:
 *
 *     @supports (backdrop-filter: blur(4px)) { .bar { … } }   @supports not (gap: 1px) { .bar > * { … } }
 *
 * Lynx answers for itself, and it is asked about what the app wrote, which this build says in other words. So it said no to
 * `backdrop-filter` and to any `selector(…)`. Here the build answers, as a browser of today does, and leaves only the rules
 * that count.
 */
import { generate, lexer, walk, type CssNode } from 'css-tree';
import { plainName } from './css-names.ts';

/**
 * What a native page shows nothing of, and an app may have another way for: `@supports not (animation-timeline: scroll())`.
 * What else does not show has no such other way in most apps, as every browser has long known it (`css-unseen.ts`).
 */
const NOT_HERE = /^(?:animation-(?:timeline|range)|(?:scroll|view)-timeline|view-transition|anchor-|position-(?:anchor|area|try)|interpolate-size|mix-blend-mode|background-blend-mode|shape-outside|initial-letter|writing-mode|corner-shape)/;

/** Take each `@supports` away, and what is in it too where the answer is no. */
export function answerSupports(ast: CssNode): void {
  walk(ast, {
    visit: 'Atrule',
    // Those within one first.
    leave(node: CssNode, item, list) {
      if (node.type !== 'Atrule' || node.name !== 'supports' || node.prelude === null || node.block === null || item === null || list === null) {
        return;
      }
      if (node.prelude.type === 'AtrulePrelude' && node.prelude.children.toArray().every(holds)) {
        node.block.children.forEach((rule) => list.insertData(rule, item));
      }
      list.remove(item);
    },
  });
}

/** Whether a condition holds: one question, or several with `and`, `or` and `not` between them. */
function holds(condition: CssNode): boolean {
  switch (condition.type) {
    case 'Condition': {
      const parts = condition.children.toArray();
      const [first] = parts;
      if (first?.type === 'Identifier' && first.name.toLowerCase() === 'not') {
        return !holds(parts[1]!);
      }
      const asked = parts.filter((part) => part.type !== 'Identifier');
      const isEither = parts.some((part) => part.type === 'Identifier' && part.name.toLowerCase() === 'or');
      return isEither ? asked.some(holds) : asked.every(holds);
    }
    case 'SupportsDeclaration':
      return condition.declaration.type === 'Declaration' && takes(condition.declaration.property, condition.declaration.value);
    case 'FeatureFunction':
      return condition.feature.toLowerCase() === 'selector' && !/::?-(?:webkit|moz|ms|o)-|:host\b|::(?:part|slotted)\b/.test(generate(condition.value));
    default:
      // `font-tech()` and the like, and what nobody knows yet.
      return false;
  }
}

/** Whether a browser of today knows a declaration, and a native page shows something of it. */
function takes(property: string, value: CssNode): boolean {
  if (property.startsWith('--')) {
    return true;
  }
  const name = plainName(property);
  // A name that only another browser has, `-moz-appearance`, stays as it is.
  return !name.startsWith('-') && !NOT_HERE.test(name) && !/\bsubgrid\b/.test(generate(value)) && lexer.matchProperty(name, value).error === null;
}
