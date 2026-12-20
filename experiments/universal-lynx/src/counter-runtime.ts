import { flushElementTree } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import {
  getActiveApplicationRuntime,
  runWithApplicationRuntime,
  type ApplicationRuntime,
  type createWriteBatch,
  type TemplateNode,
} from '@auwla/runtime/client';
import { createPressable, createView } from './elements';

export { createBuildScope, createWriteBatch, defineComponent, registerEntity } from '@auwla/runtime/client';

interface NativeText {
  readonly kind: 'raw';
  readonly element: ElementRef;
  nextSibling?: NativeNode;
  data: string;
}

interface NativeElement {
  readonly kind: 'element';
  readonly element: ElementRef;
  readonly children: readonly NativeNode[];
  readonly firstChild: NativeNode | undefined;
  readonly control?: ReturnType<typeof createControl>;
  nextSibling?: NativeNode;
}

type NativeNode = NativeText | NativeElement;

const pageIds = new WeakMap<ApplicationRuntime, number>();

export function attachCounterRuntime(runtime: ApplicationRuntime, pageId: number): void {
  pageIds.set(runtime, pageId);
}

export function createTemplateCache(roots: readonly TemplateNode[]): TemplateNode {
  const root = roots[0];
  if (roots.length !== 1 || root === undefined) {
    throw new Error('The Lynx counter requires one root element.');
  }

  return root;
}

export function cloneTemplate(template: TemplateNode, namespace?: string): NativeElement {
  const pageId = pageIds.get(getActiveApplicationRuntime());
  if (pageId === undefined || namespace === 'svg') {
    throw new Error('The Lynx counter needs an attached native page.');
  }

  const root = createNode(pageId, template);
  if (root.kind !== 'element') {
    throw new Error('The Lynx counter root must be an element.');
  }

  return root;
}

function createNode(pageId: number, template: TemplateNode): NativeNode {
  if (typeof template === 'string') {
    const element = __CreateRawText(template);
    return {
      kind: 'raw',
      element,
      get data() {
        return __GetAttributeByName(element, 'text') as string;
      },
      set data(value: string) {
        __SetAttribute(element, 'text', value);
      },
    };
  }

  if (template === null || template[1] !== 0) {
    throw new Error('The Lynx counter supports only static structure without template attributes.');
  }

  const tag = template[0];
  if (tag !== 'view' && tag !== 'text' && tag !== 'pressable') {
    throw new Error(`Unsupported element in the Lynx counter: ${tag}.`);
  }

  const children: NativeNode[] = [];
  for (const child of template.slice(2)) {
    const node = createNode(pageId, child as TemplateNode);
    const previous = children[children.length - 1];
    if (previous !== undefined) {
      previous.nextSibling = node;
    }
    children.push(node);
  }

  const firstChild = children[0];
  if (tag === 'pressable') {
    if (children.length !== 1 || firstChild?.kind !== 'element') {
      throw new Error('The Lynx counter pressable needs one label.');
    }

    const control = createControl(pageId, firstChild.element);
    return { kind: 'element', element: control.element, children, firstChild, control };
  }

  const element = tag === 'text' ? __CreateText(pageId) : createView(pageId, 'counter');
  for (const child of children) {
    __AppendElement(element, child.element);
  }

  return { kind: 'element', element, children, firstChild };
}

function createControl(pageId: number, label: ElementRef) {
  const runtime = getActiveApplicationRuntime();
  let click: (() => void) | undefined;
  const button = createPressable(pageId, label, () => {
    runWithApplicationRuntime(runtime, () => {
      click?.();
    });
    flushElementTree();
  });

  return {
    ...button,
    setClick(handler: () => void): void {
      click = handler;
    },
  };
}

export function setFixedListener(
  node: NativeElement,
  event: string,
  handler: () => void,
  batch: ReturnType<typeof createWriteBatch>,
): void {
  if (event !== 'click' || node.control === undefined) {
    throw new Error(`Unsupported event in the Lynx counter: ${event}.`);
  }

  node.control.setClick(batch.listener(handler));
}

export function setAttributeValue(node: NativeElement, name: string, value: unknown): void {
  if (name !== 'disabled' || node.control === undefined || typeof value !== 'boolean') {
    throw new Error(`Unsupported property in the Lynx counter: ${name}.`);
  }

  node.control.setDisabled(value);
}
