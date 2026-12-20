/**
 * The runtime module the Lynx build's compiled code imports (its `runtimePath`, see
 * `build/build-apps.ts`).
 *
 * It is Auwla's own client runtime with one thing replaced: compiled templates become native
 * nodes (`native-tree.ts`) instead of DOM nodes. Everything else is the runtime's own code working
 * on that tree: state, derived values, listeners and their batches, attribute writes, lists,
 * conditions, component cleanup and the page head.
 */
import {
  getActiveApplicationRuntime,
  type ApplicationRuntime,
  type TemplateNode,
} from '@auwla/runtime/client';
import { NativeNode, nativeComment, nativeFragment, nativeText } from './native-tree';

export * from '@auwla/runtime/client';

/** The Lynx page each application runtime renders on, by the page element's unique id. */
const pageIds = new WeakMap<ApplicationRuntime, number>();

/** Render `runtime`'s templates on the page with this unique id (`mount-app.ts`). */
export function attachNativePage(runtime: ApplicationRuntime, pageId: number): void {
  pageIds.set(runtime, pageId);
}

/** A compiled template needs no preparation: each clone reads it directly. */
export function createTemplateCache(roots: readonly TemplateNode[]): readonly TemplateNode[] {
  return roots;
}

/**
 * Make native nodes for a compiled template: `[tag, attributes, ...children]` for an element,
 * a string for text, `null` for a placeholder comment. Several roots come in a fragment.
 */
export function cloneTemplate(roots: readonly TemplateNode[], namespace?: string): NativeNode {
  const pageId = pageIds.get(getActiveApplicationRuntime());
  if (pageId === undefined) {
    throw new Error('auwla: this application runtime has no native page (attachNativePage).');
  }
  if (namespace === 'svg') {
    throw new Error('auwla: SVG has no native element. Keep <svg> out of shared markup.');
  }

  if (roots.length === 1) {
    return createNode(pageId, roots[0]!, null);
  }

  const fragment = nativeFragment();
  for (const root of roots) {
    fragment.appendChild(createNode(pageId, root, null));
  }

  return fragment;
}

/** One template node, made under a parent element whose tag is `parentTag` (null at a root). */
function createNode(pageId: number, template: TemplateNode, parentTag: string | null): NativeNode {
  if (template === null) {
    return nativeComment();
  }

  if (typeof template === 'string') {
    // Text shows only inside <Text> (or is a head tag's words). Elsewhere a template's only
    // strings are the empty anchors that slots and lists mark their places with.
    const insideText = parentTag === 'text';
    if (template !== '' && !insideText && parentTag !== 'title') {
      throw new Error(`auwla: the text "${template}" is not inside a <Text>. Native hosts show text only in <Text>.`);
    }

    return nativeText(template, insideText);
  }

  const tag = template[0];
  const attributes = template[1];
  const node = NativeNode.element(tag, pageId);

  // Static attributes come in pairs: class, scope attributes, placeholder.
  if (attributes !== 0) {
    for (let index = 0; index < attributes.length; index += 2) {
      node.setAttribute(attributes[index] as string, attributes[index + 1] as string);
    }
  }

  for (const child of template.slice(2)) {
    node.appendChild(createNode(pageId, child as TemplateNode, tag));
  }

  return node;
}
