/**
 * Compiled templates as native nodes: what `@auwla/runtime` has in its `markup.ts`, for a native page.
 *
 * The build puts this in that module's place (`src/build/native-build.ts`), and does not only hand it to the compiled code.
 * The runtime clones templates itself too, in helpers such as `staticBranch`, and those have to make the same nodes.
 */
import type { TemplateNode } from '@auwla/runtime/client';
import { DRAWING_TAG } from '../../elements/svg/drawing';
import { isFlowTag } from '../layout/flow';
import { activePageId, NativeNode, nativeComment, nativeFragment, nativeText } from './native-tree';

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
  for (const root of roots) {
    fragment.appendChild(createNode(pageId, root, null, drawn));
  }

  return fragment;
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
    // Text shows only inside <Text> (or is a head tag's words). Elsewhere a template's only
    // strings are the empty anchors that slots and lists mark their places with.
    if (drawn) {
      return nativeText(template, false);
    }
    const insideText = parentTag === 'text';
    const mayHoldWords = insideText || parentTag === 'title' || parentTag === 'option'
      || (__AUWLA_HTML__ && parentTag !== null && isFlowTag(parentTag));
    if (template !== '' && !mayHoldWords && parentTag !== null) {
      throw new Error(`auwla: the text "${template}" is not inside a <Text>. Native hosts show text only in <Text>.`);
    }

    return nativeText(template, insideText);
  }

  const tag = template[0];
  const attributes = template[1];
  // An `<svg>` inside another is a shape of the outer one.
  const node = drawn && (tag !== DRAWING_TAG || parentTag !== null) ? NativeNode.shape(tag) : NativeNode.element(tag, pageId);

  // Static attributes come in pairs: class, scope attributes, placeholder.
  if (attributes !== 0) {
    for (let index = 0; index < attributes.length; index += 2) {
      node.setAttribute(attributes[index] as string, attributes[index + 1] as string);
    }
  }

  for (const child of template.slice(2)) {
    node.appendChild(createNode(pageId, child as TemplateNode, tag, drawn || tag === DRAWING_TAG));
  }

  return node;
}
