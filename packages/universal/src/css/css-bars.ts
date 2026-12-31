/**
 * An app's own look for a `<progress>` and a `<meter>`. Each browser has names of its own for the parts of the bar, and a rule
 * for one of them is a rule here for the box that is this part (`elements/progress/progress.ts`):
 *
 *     progress::-webkit-progress-value { … }   →   progress .aw-bar-fill { … }
 */
import { List, walk, type CssNode } from 'css-tree';
import { BAR_CLASS, FILL_CLASS, VERDICT_CLASS_PREFIX } from '../shared/lynx-names.ts';

const PARTS: Readonly<Record<string, readonly string[]>> = {
  '-webkit-progress-bar': [BAR_CLASS],
  '-webkit-meter-bar': [BAR_CLASS],
  '-webkit-progress-value': [FILL_CLASS],
  // In Firefox, both of these are the part that is full.
  '-moz-progress-bar': [FILL_CLASS],
  '-moz-meter-bar': [FILL_CLASS],
  '-webkit-meter-optimum-value': [FILL_CLASS, `${VERDICT_CLASS_PREFIX}good`],
  '-webkit-meter-suboptimum-value': [FILL_CLASS, `${VERDICT_CLASS_PREFIX}fair`],
  '-webkit-meter-even-less-good-value': [FILL_CLASS, `${VERDICT_CLASS_PREFIX}poor`],
};

/** An app with one of the two, by its compiled code: in a template, `["progress",0,…`, or made by a call. */
export const HAS_BAR = /\[\s*["'`](?:progress|meter)["'`]\s*,\s*(?:\d|null|\[)|["']?createElement["']?\s*[(),[\s]+["'`](?:progress|meter)["'`]/;

export function barsAsElements(ast: CssNode): void {
  walk(ast, {
    visit: 'Selector',
    enter(selector) {
      if (selector.type !== 'Selector') {
        return;
      }
      const parts = selector.children.toArray();
      const at = parts.findIndex((part) => part.type === 'PseudoElementSelector' && PARTS[part.name] !== undefined);
      const named = parts[at];
      if (named?.type === 'PseudoElementSelector') {
        const classes = PARTS[named.name]!.map((name): CssNode => ({ type: 'ClassSelector', name }));
        const within: CssNode[] = at === 0 ? [] : [{ type: 'Combinator', name: ' ' }];
        selector.children = new List<CssNode>().fromArray([...parts.slice(0, at), ...within, ...classes, ...parts.slice(at + 1)]);
      }
    },
  });
}
