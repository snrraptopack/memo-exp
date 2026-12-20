import { flushElementTree, isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import type { DocumentLike } from '@auwla/runtime/client';
import type { createPressable } from './elements';

export interface NativeControl extends ReturnType<typeof createPressable> {
  setClick(handler: () => void): void;
}

// Auwla's regions and slots need anchors and fragments. Keep them in this
// tree without introducing additional views into the native layout.
export class NativeNode {
  readonly childNodes: NativeNode[] = [];
  readonly ownerDocument = nativeDocument;
  parentNode: NativeNode | null = null;

  constructor(
    readonly nodeType: 1 | 3 | 8 | 11,
    readonly element?: ElementRef,
    readonly control?: NativeControl,
    private text = '',
  ) {}

  get firstChild(): NativeNode | null {
    return this.childNodes[0] ?? null;
  }

  get nextSibling(): NativeNode | null {
    const siblings = this.parentNode?.childNodes;
    if (siblings === undefined) {
      return null;
    }

    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  get data(): string {
    if (this.element !== undefined && this.nodeType === 3) {
      return __GetAttributeByName(this.element, 'text') as string;
    }

    return this.text;
  }

  set data(value: string) {
    this.text = value;
    if (this.element !== undefined && this.nodeType === 3) {
      __SetAttribute(this.element, 'text', value);
    }
  }

  appendChild(node: NativeNode): NativeNode {
    return this.insertBefore(node, null);
  }

  insertBefore(node: NativeNode, before: NativeNode | null): NativeNode {
    if (before !== null && before.parentNode !== this) {
      throw new Error('The insertion anchor must belong to its parent.');
    }
    if (node === before) {
      return node;
    }
    if (node.nodeType === 11) {
      for (const child of [...node.childNodes]) {
        this.insertBefore(child, before);
      }

      return node;
    }

    const previous = node.parentNode;
    if (previous?.element !== undefined && node.element !== undefined) {
      throw new Error('Moving an attached Lynx element is outside this experiment.');
    }
    previous?.unlink(node);

    const index = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    this.childNodes.splice(index, 0, node);
    node.parentNode = this;

    if (this.element !== undefined && node.element !== undefined) {
      // A logical anchor may sit before another real native sibling.
      let next = node.nextSibling;
      while (next !== null && next.element === undefined) {
        next = next.nextSibling;
      }

      if (next?.element === undefined) {
        __AppendElement(this.element, node.element);
      } else {
        __InsertElementBefore(this.element, node.element, next.element);
      }
    }

    return node;
  }

  removeChild(node: NativeNode): NativeNode {
    if (node.parentNode !== this) {
      throw new Error('The removed node must belong to its parent.');
    }

    node.control?.dispose();
    const hasNativeChildren = node.childNodes.some((child) => child.element !== undefined);
    for (const child of [...node.childNodes]) {
      node.removeChild(child);
    }

    if (this.element !== undefined && node.element !== undefined && !isDestroyed()) {
      if (hasNativeChildren) {
        // On a live page, Lynx commits child removals before losing their parent.
        // During host shutdown Lynx owns layout teardown and rejects a flush.
        flushElementTree();
      }
      __RemoveElement(this.element, node.element);
    }
    this.unlink(node);

    return node;
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  private unlink(node: NativeNode): void {
    this.childNodes.splice(this.childNodes.indexOf(node), 1);
    node.parentNode = null;
  }
}

const nativeDocument = {
  createComment(data: string): NativeNode {
    return new NativeNode(8, undefined, undefined, data);
  },
  createTextNode(data: string): NativeNode {
    return new NativeNode(3, undefined, undefined, data);
  },
  createDocumentFragment(): NativeNode {
    return new NativeNode(11);
  },
};

// The experiment implements the structural methods used by this compiled app.
export const nativeRuntimeDocument = nativeDocument as unknown as DocumentLike;
