/**
 * The names a browser has for the kinds of nodes: `event.target instanceof HTMLInputElement`. Every node of a native page is of
 * one class, so each name here looks at what the node is.
 */
import { defineMissing } from '../web-platform/define';

const [ELEMENT, TEXT, COMMENT, DOCUMENT, FRAGMENT] = [1, 3, 8, 9, 11];
const SVG = 'http://www.w3.org/2000/svg';

interface NodeLike {
  readonly nodeType?: number;
  readonly localName?: string;
  readonly namespaceURI?: string;
}

/**
 * The names for one tag, or for several. The others are only `HTMLElement`. In plain text, as a list that
 * begins with `canvas` is how the build finds an app that has one (`BROWSER_PARTS` in `native-build.ts`).
 */
const TAGS: Readonly<Record<string, string>> = {
  Anchor: 'a', Audio: 'audio', Button: 'button', Canvas: 'canvas', Dialog: 'dialog', Div: 'div', Form: 'form',
  Heading: 'h1 h2 h3 h4 h5 h6', Html: 'html', Image: 'img', Input: 'input', Label: 'label', LI: 'li',
  Media: 'audio video', OList: 'ol', Option: 'option', Paragraph: 'p', Select: 'select', Span: 'span',
  TextArea: 'textarea', UList: 'ul', Video: 'video',
};

/** A class that nothing is made of, and that a node counts as when `is` says so. */
function kind(name: string, is: (node: NodeLike) => boolean): unknown {
  const made = class {
    constructor() {
      throw new TypeError(`auwla: ${name} cannot be made with new. Use document.createElement().`);
    }

    static [Symbol.hasInstance](node: unknown): boolean {
      return typeof node === 'object' && node !== null && typeof (node as NodeLike).nodeType === 'number' && is(node);
    }
  };
  Object.defineProperty(made, 'name', { value: name });
  return made;
}

/**
 * What `querySelectorAll`, `children` and `childNodes` give is a plain array here. One with nodes in it counts as a list of
 * nodes. An empty one may be anything, so it counts as none.
 */
class NodeList {
  static [Symbol.hasInstance](list: unknown): boolean {
    return Array.isArray(list) && list.length > 0 && list.every((node) => typeof (node as NodeLike | null)?.nodeType === 'number');
  }
}

export function installElementTypes(): void {
  defineMissing('NodeList', NodeList);
  defineMissing('HTMLCollection', NodeList);
  const isShape = ({ namespaceURI }: NodeLike) => namespaceURI === SVG;
  const kinds: Record<string, (node: NodeLike) => boolean> = {
    Node: () => true,
    Element: ({ nodeType }) => nodeType === ELEMENT,
    HTMLElement: (node) => node.nodeType === ELEMENT && !isShape(node),
    SVGElement: (node) => node.nodeType === ELEMENT && isShape(node),
    Text: ({ nodeType }) => nodeType === TEXT,
    Comment: ({ nodeType }) => nodeType === COMMENT,
    Document: ({ nodeType }) => nodeType === DOCUMENT,
    DocumentFragment: ({ nodeType }) => nodeType === FRAGMENT,
  };
  for (const [name, tags] of Object.entries(TAGS)) {
    kinds[`HTML${name}Element`] = ({ nodeType, localName }) => nodeType === ELEMENT && tags.split(' ').includes(localName ?? '');
  }
  for (const [name, is] of Object.entries(kinds)) {
    if (!(name in globalThis)) {
      defineMissing(name, kind(name, is));
    }
  }
}
