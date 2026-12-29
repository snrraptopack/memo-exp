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
import { activePageId, NativeNode, nativeComment, nativeFragment, nativeText } from './native-tree';

/** HTML flow tags whose template children are almost always text rather than layout boxes. */
const ALWAYS_TEXT_TAGS: ReadonlySet<string> = new Set([
  'abbr', 'b', 'cite', 'code', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'i', 'label', 'mark', 'p', 'q', 's', 'small', 'strong', 'sub', 'sup', 'time', 'u',
]);

/** A compiled template needs no preparation: each clone reads it directly. */
export function createTemplateCache(roots: readonly TemplateNode[]): readonly TemplateNode[] {
  return roots;
}

/**
 * Make native nodes for a compiled template: `[tag, attributes, ...children]` for an element,
 * a string for text, `null` for a placeholder comment. Several roots come in a fragment.
 */
export function cloneTemplate(roots: readonly TemplateNode[], namespace?: string): NativeNode {
  const pageId = activePageId();
  // In the SVG namespace the roots are an `<svg>`, or shapes that go into one.
  const drawn = namespace === 'svg';

  if (roots.length === 1) {
    return createNode(pageId, roots[0]!, null, drawn);
  }

  const fragment = nativeFragment();
  for (let i = 0; i < roots.length; i++) {
    fragment.appendChild(createNode(pageId, roots[i]!, null, drawn));
  }

  return fragment;
}

/** Cached per-template result of `prefersTextTemplate`, invalidated when style notes change. */
const textTemplateCache = new WeakMap<readonly unknown[], { readonly version: number; readonly value: boolean }>();

/**
 * Whether an element template should start directly as a Lynx `<text>` element instead of
 * creating a throwaway `<view>` and swapping it on the first flush.
 */
function prefersTextTemplate(tag: string, attributes: 0 | readonly (string | number)[], template: readonly unknown[]): boolean {
  const version = styleNotesVersion();
  const cached = textTemplateCache.get(template);
  if (cached !== undefined && cached.version === version) {
    return cached.value;
  }
  const value = computePrefersTextTemplate(tag, attributes, template);
  textTemplateCache.set(template, { version, value });
  return value;
}

function computePrefersTextTemplate(tag: string, attributes: 0 | readonly (string | number)[], template: readonly unknown[]): boolean {
  if (template.length <= 2 || !isFlowTag(tag) || tag === 'button') {
    return false;
  }
  let hasNonEmptyText = false;
  for (let i = 2; i < template.length; i++) {
    const child = template[i];
    if (typeof child === 'string') {
      if (child !== '') hasNonEmptyText = true;
    } else if (!Array.isArray(child) || child[0] !== 'br') {
      return false;
    }
  }
  // Check static classes/scope attributes so flex/scroll/blur containers stay `<view>`.
  let hasClassAttr = false;
  const classes: string[] = HTML_TAGS.has(tag) ? [HTML_CLASS, tagClass(tag)] : [];
  if (attributes !== 0) {
    for (let i = 0; i < attributes.length; i += 2) {
      const name = attributes[i] as string;
      if (name === 'class') {
        hasClassAttr = true;
        const val = String(attributes[i + 1]).trim();
        if (val !== '') classes.push(val);
      } else if (name.startsWith('data-aw-s-')) {
        classes.push(`aw-s-${name.slice('data-aw-s-'.length)}`);
      } else if (name === 'style' || name === 'hidden') {
        return false;
      }
    }
  }
  if (!hasNonEmptyText && !ALWAYS_TEXT_TAGS.has(tag) && !(tag === 'span' && !hasClassAttr)) {
    return false;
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
  const attributes = template[1];
  const isShape = drawn && (tag !== DRAWING_TAG || parentTag !== null);
  const hasAttributes = attributes !== 0 && attributes.length > 0;
  // An `<svg>` inside another is a shape of the outer one.
  const node = isShape
    ? NativeNode.shape(tag)
    : NativeNode.element(tag, pageId, hasAttributes, prefersTextTemplate(tag, attributes, template));

  // Static attributes come in pairs: class, scope attributes, placeholder.
  if (hasAttributes) {
    node.applyInitialAttributes(attributes);
  }

  const childDrawn = drawn || tag === DRAWING_TAG;
  for (let i = 2; i < template.length; i++) {
    node.appendChild(createNode(pageId, template[i] as TemplateNode, tag, childDrawn));
  }

  return node;
}
