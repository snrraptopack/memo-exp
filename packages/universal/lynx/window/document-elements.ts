/**
 * What `document` has of the page's elements: `querySelector`, `createElement`, `body` and the like. It is added to `document`
 * (`document.ts`) here, as the page starts.
 */
import { attachedPage, nativePage, onPage } from '../tree/attached-page';
import { nativeRuntimeDocument, NativeNode } from '../tree/native-tree';
import { pageDocument } from './document';
import { documentElement } from './html-element';

/**
 * `<head>`, for code that puts something there: a `<meta>`, or the `<style>` of a package. It keeps all of it and shows none.
 * **The rules of such a `<style>` do not apply**, as Lynx takes styles from the bundle alone.
 */
let head: NativeNode | undefined;

const all = (selector: string) => [...head?.querySelectorAll(selector) ?? [], ...attachedPage()?.querySelectorAll(selector) ?? []];

/** For what code makes by hand: the link of a download, a canvas to draw a picture on, the parts of a library. */
function createElement(tag: string): NativeNode {
  const node = NativeNode.element(String(tag).toLowerCase(), nativePage().pageId);
  node.picture?.loading.madeInCode();
  return node;
}

function install(): void {
  onPage(() => documentElement.show());

  // The runtime makes its nodes by these too. Only an element of its own is of the app that is being built (`native-tree.ts`).
  const { createComment, createTextNode, createDocumentFragment, createElementNS } = nativeRuntimeDocument;
  Object.assign(pageDocument, {
    createComment,
    createTextNode,
    createDocumentFragment,
    createElement,
    createElementNS: (namespace: string, tag: string) => (namespace.endsWith('/svg') ? createElementNS(namespace, tag) : createElement(tag)),
    documentElement,
    scrollingElement: documentElement,
    querySelectorAll: all,
    querySelector: (selector: string) => all(selector)[0] ?? null,
    getElementById: (id: string) => all(`[id="${id}"]`)[0] ?? null,
    getElementsByTagName: (tag: string) => all(tag),
    getElementsByClassName: (names: string) => all(names.trim().split(/\s+/).map((name) => `.${name}`).join('')),
    contains: (node: { readonly isConnected?: boolean } | null) => node?.isConnected === true,
  });
  // Where code puts what is over the page, or a link before it presses it.
  Object.defineProperty(pageDocument, 'body', { configurable: true, get: () => attachedPage() ?? null });
  Object.defineProperty(pageDocument, 'head', { configurable: true, get: () => head ??= NativeNode.element('head', 0) });
  NativeNode.prototype.ownerDocument = pageDocument as unknown as NativeNode['ownerDocument'];
}

// Before any of the app's modules run: the page's entry imports this file before them. The background thread runs none.
if (__MAIN_THREAD__) {
  install();
}
