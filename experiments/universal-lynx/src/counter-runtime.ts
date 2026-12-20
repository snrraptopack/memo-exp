import { flushElementTree } from '@lynx-js/lynx-runtime/mts';
import {
  getActiveApplicationRuntime,
  runWithApplicationRuntime,
  type ApplicationRuntime,
  type createWriteBatch,
  type TemplateNode,
} from '@auwla/runtime/client';
import { createPressable, createView } from './elements';
import { NativeNode, type NativeControl } from './native-tree';

export {
  childSlot,
  cleanupSites,
  createBuildScope,
  createCompiledValue,
  createCondRegion,
  createWriteBatch,
  defineComponent,
  disposeSlot,
  getActiveEnvironment,
  registerEntity,
  renderNamespace,
  valueBranch,
} from '@auwla/runtime/client';

const pageIds = new WeakMap<ApplicationRuntime, number>();

export function attachCounterRuntime(runtime: ApplicationRuntime, pageId: number): void {
  pageIds.set(runtime, pageId);
}

export function createTemplateCache(roots: readonly TemplateNode[]): readonly TemplateNode[] {
  return roots;
}

export function cloneTemplate(roots: readonly TemplateNode[], namespace?: string): NativeNode {
  const pageId = pageIds.get(getActiveApplicationRuntime());
  if (pageId === undefined || namespace === 'svg') {
    throw new Error('The Lynx counter needs an attached native page.');
  }

  if (roots.length === 1) {
    return createNode(pageId, roots[0]!, false);
  }

  const fragment = new NativeNode(11);
  for (const root of roots) {
    fragment.appendChild(createNode(pageId, root, false));
  }

  return fragment;
}

function createNode(pageId: number, template: TemplateNode, insideText: boolean): NativeNode {
  if (typeof template === 'string') {
    const element = insideText ? __CreateRawText(template) : undefined;
    return new NativeNode(3, element, undefined, template);
  }
  if (template === null) {
    return new NativeNode(8);
  }
  if (template[1] !== 0) {
    throw new Error('The Lynx counter template supports only static structure without template attributes.');
  }

  const tag = template[0];
  let node: NativeNode;
  switch (tag) {
    case 'pressable': {
      const control = createControl(pageId);
      node = new NativeNode(1, control.element, control);
      break;
    }
    case 'view':
      node = new NativeNode(1, createView(pageId, 'stack'));
      break;
    case 'text':
      node = new NativeNode(1, __CreateText(pageId));
      break;
    default:
      throw new Error(`Unsupported element in the Lynx counter: ${tag}.`);
  }

  for (const child of template.slice(2)) {
    node.appendChild(createNode(pageId, child as TemplateNode, tag === 'text'));
  }

  return node;
}

function createControl(pageId: number): NativeControl {
  const runtime = getActiveApplicationRuntime();
  let click: (() => void) | undefined;
  const button = createPressable(pageId, () => {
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
  node: NativeNode,
  event: string,
  handler: () => void,
  batch: ReturnType<typeof createWriteBatch>,
): void {
  if (event !== 'click' || node.control === undefined) {
    throw new Error(`Unsupported event in the Lynx counter: ${event}.`);
  }

  node.control.setClick(batch.listener(handler));
}

export function setAttributeValue(node: NativeNode, name: string, value: unknown): void {
  if (name !== 'disabled' || node.control === undefined || typeof value !== 'boolean') {
    throw new Error(`Unsupported property in the Lynx counter: ${name}.`);
  }

  node.control.setDisabled(value);
}
