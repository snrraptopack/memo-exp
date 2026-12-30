/**
 * Compiled templates as native nodes: what `@auwla/runtime` has in its `markup.ts`, for a native page.
 *
 * The build puts this in that module's place (`src/build/native-build.ts`), and does not only hand it to the compiled code.
 * The runtime clones templates itself too, in helpers such as `staticBranch`, and those have to make the same nodes.
 */
import type { TemplateNode } from '@auwla/runtime/client';
import { DRAWING_TAG, HTML_TAGS, tagClass } from '../../src/shared/html-tags';
import { HTML_CLASS } from '../../src/shared/lynx-names';
import { isFlowTag } from '../layout/flow';
import { hintsFor, styleNotesVersion } from '../styles/style-notes';
import { NONE } from './entries';
import { activePageId, ElementTemplate, NativeNode, nativeComment, nativeFragment, nativeText } from './native-tree';

/** HTML flow tags whose template children are almost always text rather than layout boxes. */
const ALWAYS_TEXT_TAGS: ReadonlySet<string> = new Set([
  'abbr', 'b', 'cite', 'code', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'i', 'label', 'mark', 'p', 'q', 's', 'small', 'strong', 'sub', 'sup', 'time', 'u',
]);

/** An element of a compiled template: `[tag, attributes, ...children]`. */
type TemplateElement = Exclude<TemplateNode, string | null>;

/** A compiled template needs no preparation: each clone reads it directly. */
export function createTemplateCache(roots: readonly TemplateNode[]): readonly TemplateNode[] {
  return roots;
}

/**
 * Make native nodes for a compiled template: `[tag, attributes, ...children]` for an element,
 * a string for text, `null` for a placeholder comment. Several roots come in a fragment.
 */
export function cloneTemplate(roots: readonly TemplateNode[], namespace?: string): NativeNode {
  if (knownSince !== styleNotesVersion()) {
    // Which of them are likely to be words goes by the styles.
    knownSince = styleNotesVersion();
    known = new WeakMap();
  }
  const pageId = activePageId();
  // In the SVG namespace the roots are an `<svg>`, or shapes that go into one.
  const drawn = namespace === 'svg';

  if (roots.length === 1) {
    return createNode(pageId, roots[0]!, null, drawn);
  }

  const fragment = nativeFragment();
  for (let i = 0; i < roots.length; i++) {
    fragment.adopt(createNode(pageId, roots[i]!, null, drawn), null);
  }

  return fragment;
}

/** What those that are made from one element of a template have in common, since `knownSince`. */
let known = new WeakMap<TemplateElement, ElementTemplate>();
let knownSince = -1;

function knownOf(template: TemplateElement): ElementTemplate {
  let one = known.get(template);
  if (one === undefined) {
    // Static attributes come in pairs: class, scope attributes, placeholder.
    const [tag, pairs] = template;
    const attributes = pairs === 0 || pairs.length === 0 ? NONE : new Map<string, string>();
    if (pairs !== 0) {
      for (let i = 0; i < pairs.length; i += 2) {
        (attributes as Map<string, string>).set(pairs[i]!, String(pairs[i + 1]));
      }
    }
    one = new ElementTemplate(tag, attributes);
    one.prefersWords = prefersWords(tag, attributes, template);
    known.set(template, one);
  }
  return one;
}

/**
 * Whether an element of a template is likely to be words, so that it begins as a Lynx `<text>` and not as a `<view>` that is
 * thrown away once its words are in it. Once one was laid out, the next goes by that (`ElementTemplate.isWords`).
 */
function prefersWords(tag: string, attributes: ReadonlyMap<string, string>, template: TemplateElement): boolean {
  if (template.length <= 2 || !isFlowTag(tag) || tag === 'button' || attributes.has('style') || attributes.has('hidden')) {
    return false;
  }
  let hasText = false;
  for (let i = 2; i < template.length; i++) {
    const child = template[i];
    if (typeof child === 'string') {
      hasText ||= child !== '';
    } else if (!Array.isArray(child) || child[0] !== 'br') {
      return false;
    }
  }
  if (!hasText && !ALWAYS_TEXT_TAGS.has(tag) && !(tag === 'span' && !attributes.has('class'))) {
    return false;
  }
  // One that is a flexbox, scrolls or blurs what is behind it stays a box.
  const classes: string[] = HTML_TAGS.has(tag) ? [HTML_CLASS, tagClass(tag)] : [];
  for (const [name, value] of attributes) {
    if (name === 'class' && value.trim() !== '') {
      classes.push(value.trim());
    } else if (name.startsWith('data-aw-s-')) {
      classes.push(`aw-s-${name.slice('data-aw-s-'.length)}`);
    }
  }
  const hints = hintsFor(classes.join(' '));
  return hints.display !== 'flex' && hints.display !== 'inline-flex' && hints.scroll === undefined && !hints.blur && hints.boxed !== true;
}

/**
 * One template node, made under a parent element whose tag is `parentTag` (null at a root). `drawn`
 * says that it is part of a drawing (`drawing.ts`).
 */
function createNode(pageId: number, template: TemplateNode, parentTag: string | null, drawn: boolean): NativeNode {
  if (template === null) {
    return nativeComment();
  }
  if (typeof template === 'string') {
    return nativeText(template);
  }

  const tag = template[0];
  const one = knownOf(template);
  // An `<svg>` inside another is a shape of the outer one.
  const isShape = drawn && (tag !== DRAWING_TAG || parentTag !== null);
  const node = isShape ? NativeNode.shape(tag, one) : NativeNode.ofTemplate(one, pageId, one.isWords ?? one.prefersWords);

  if (template.length > 2) {
    // A few are not made anew each time, but dressed at once (`canWait`). They hear of what comes in.
    const isDressed = !isShape && node.bare === 0;
    const childDrawn = drawn || tag === DRAWING_TAG;
    for (let i = 2; i < template.length; i++) {
      const child = createNode(pageId, template[i] as TemplateNode, tag, childDrawn);
      if (isDressed) {
        node.appendChild(child);
      } else {
        node.adopt(child, null);
      }
    }
  }

  return node;
}
