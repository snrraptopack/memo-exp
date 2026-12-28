/** A page with drawings for a test, and what Lynx is given of them. */
import { mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { cssContext, plainCss, toLynxCss } from '../../src/css/lynx-css.ts';

export interface FakeElement {
  readonly children: FakeElement[];
  styles?: string;
  content?: string;
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

export const { flushPage } = await import('../../lynx/tree/flush');
export const { setStyleNotes } = await import('../../lynx/styles/style-notes');
export const { NativeNode, nativeText } = await import('../../lynx/tree/native-tree');
export const { documentElement } = await import('../../lynx/window/html-element');
await import('../../elements/svg/drawing-styles');
export type Node = InstanceType<typeof NativeNode>;

export const make = (): FakeElement => ({ children: [] });
const parents = new Map<FakeElement, FakeElement>();
let isDark = false;
let id = 1;
/** Begin a page for one test. */
export function startPage(): void {
  isDark = false;
  stubGlobal('SystemInfo', { platform: 'Linux' });
  stubGlobal('matchMedia', (query: string) => ({ get matches() { return isDark && query.includes('dark'); }, addEventListener() {} }));
  for (const name of ['__CreateView', '__CreateText', '__CreateScrollView', '__CreateRawText', '__CreateImage', '__CreateElement']) {
    stubGlobal(name, make);
  }
  for (const name of ['__SetID', '__SetClasses', '__AddInlineStyle', '__AddEventListener', '__RemoveEventListener', '__InvokeUIMethod']) {
    stubGlobal(name, () => undefined);
  }
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; });
  stubGlobal('__SetAttribute', (element: FakeElement, name: string, value: string) => {
    if (name === 'content') {
      element.content = value;
    }
  });
  stubGlobal('__GetElementUniqueID', (element: { id?: number }) => (element.id ??= id++));
  stubGlobal('__GetParent', (child: FakeElement) => parents.get(child));
  stubGlobal('__NextElement', (child: FakeElement) => { const all = parents.get(child)!.children; return all[all.indexOf(child) + 1]; });
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => { parent.children.push(child); parents.set(child, parent); });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    parent.children.splice(parent.children.indexOf(before), 0, child);
    parents.set(child, parent);
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => { parent.children.splice(parent.children.indexOf(child), 1); });
}

/** Have the phone be dark, or light again. */
export function setDark(is: boolean): void {
  isDark = is;
}

let main: Node | undefined;
export function endPage(): void {
  main?.remove();
  flushPage();
  documentElement.removeAttribute('data-theme');
  setStyleNotes(undefined);
  unstubAllGlobals();
}

/** The start of a page with these styles. `code` is what the app's templates have. */
export function styled(css: string, code = ''): Node {
  setStyleNotes(notesOf(css, code).notes);
  const page = NativeNode.page(make() as never);
  documentElement.show();
  main = html('main', {}, page);
  return main;
}

export function notesOf(css: string, code = '') {
  const [plain = ''] = plainCss([css]);
  const context = cssContext([plain], [], '', code);
  return { lynx: toLynxCss(plain, context), notes: context.notes };
}

export function html(tag: string, attributes: Readonly<Record<string, string>>, parent: Node): Node {
  return put(NativeNode.element(tag, 0), attributes, parent);
}

export function shape(tag: string, attributes: Readonly<Record<string, string>>, parent: Node): Node {
  return put(NativeNode.shape(tag), attributes, parent);
}

function put(node: Node, attributes: Readonly<Record<string, string>>, parent: Node): Node {
  Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
  parent.appendChild(node);
  return node;
}

/** What Lynx is to draw, without what each drawing has. */
export function drawn(svg: Node): string {
  flushPage();
  return (svg.element as unknown as FakeElement).content!.replace(' xmlns="http://www.w3.org/2000/svg"', '');
}
