/**
 * `MutationObserver`: tells an app what came into a part of the page, what left it, and which attributes and words changed. A
 * carousel starts anew by it as its slides do.
 *
 * The tree says each change as it makes it (`TreeChanges` in `native-tree.ts`), and `<html>` says its own. What code writes to
 * `element.style` is no change of an attribute here.
 *
 * https://dom.spec.whatwg.org/#mutation-observers
 */
import { getActiveApplicationRuntime } from '@auwla/runtime/client';
import { hearTreeChanges, type NativeNode, type TreeChanges } from '../../tree/native-tree';
import { defineMissing } from '../../web-platform/define';
import { tellObserver } from './tell';

interface Options {
  readonly childList?: boolean;
  readonly attributes?: boolean;
  readonly characterData?: boolean;
  readonly subtree?: boolean;
  readonly attributeOldValue?: boolean;
  readonly characterDataOldValue?: boolean;
  readonly attributeFilter?: readonly string[];
}

/** An element, a text, `<html>` or the document. */
interface Watched {
  readonly nodeType: number;
  readonly parentNode?: Watched | null;
}

/** What an observer is told of one change. */
interface MutationRecord {
  readonly type: 'childList' | 'attributes' | 'characterData';
  readonly target: Watched;
  readonly addedNodes: readonly NativeNode[];
  readonly removedNodes: readonly NativeNode[];
  readonly previousSibling: NativeNode | null;
  readonly nextSibling: NativeNode | null;
  readonly attributeName: string | null;
  readonly attributeNamespace: null;
  readonly oldValue: string | null;
}

type Callback = (records: MutationRecord[], observer: MutationObserver) => void;

const DOCUMENT = 9;
const NO_CHANGE = {
  addedNodes: [], removedNodes: [], previousSibling: null, nextSibling: null, attributeName: null, attributeNamespace: null, oldValue: null,
} as const;

const observing = new Set<MutationObserver>();

/** Whether `target` is in `root`, or is it. All of the page is in `<html>` and in the document. */
function isWithin(target: Watched, root: Watched): boolean {
  if ((root as { readonly localName?: string }).localName === 'html' || root.nodeType === DOCUMENT) {
    return target === root || (target as { readonly isConnected?: boolean }).isConnected === true;
  }
  for (let node: Watched | null | undefined = target; node != null; node = node.parentNode) {
    if (node === root) {
      return true;
    }
  }
  return false;
}

function note(record: MutationRecord): void {
  observing.forEach((observer) => observer.note(record));
}

const changes: TreeChanges = {
  children(target, addedNodes, removedNodes, previousSibling, nextSibling) {
    note({ ...NO_CHANGE, type: 'childList', target, addedNodes, removedNodes, previousSibling, nextSibling });
  },
  attribute(target, attributeName, oldValue) {
    note({ ...NO_CHANGE, type: 'attributes', target: target as Watched, attributeName, oldValue });
  },
  text(target, oldValue) {
    note({ ...NO_CHANGE, type: 'characterData', target, oldValue });
  },
};

export class MutationObserver {
  private readonly runtime = getActiveApplicationRuntime();
  private readonly watched = new Map<Watched, Options>();
  private records: MutationRecord[] = [];

  constructor(private readonly callback: Callback) {}

  observe(target: Watched, options: Options = {}): void {
    const {
      attributes = options.attributeFilter !== undefined || options.attributeOldValue !== undefined,
      characterData = options.characterDataOldValue !== undefined,
    } = options;
    if (options.childList !== true && !attributes && !characterData) {
      throw new TypeError('auwla: MutationObserver.observe() needs `childList`, `attributes` or `characterData` to be true.');
    }
    this.watched.set(target, { ...options, attributes, characterData });
    observing.add(this);
    hearTreeChanges(changes);
  }

  disconnect(): void {
    this.watched.clear();
    this.records = [];
    observing.delete(this);
    if (observing.size === 0) {
      hearTreeChanges(null);
    }
  }

  takeRecords(): MutationRecord[] {
    const { records } = this;
    this.records = [];
    return records;
  }

  /** Keep `record` for the app, if it asked for such a one. */
  note(record: MutationRecord): void {
    const { type, target, attributeName } = record;
    const asking = [...this.watched].filter(([root, options]) => (
      options[type] === true
      && (type !== 'attributes' || options.attributeFilter?.includes(attributeName!) !== false)
      && (root === target || (options.subtree === true && isWithin(target, root)))
    ));
    if (asking.length === 0) {
      return;
    }
    const wantsOld = asking.some(([, options]) => (type === 'attributes' ? options.attributeOldValue : options.characterDataOldValue) === true);
    this.records.push(wantsOld ? record : { ...record, oldValue: null });
    if (this.records.length === 1) {
      queueMicrotask(() => this.tell());
    }
  }

  private tell(): void {
    // Empty when the app took them itself, or stopped observing.
    if (this.records.length > 0) {
      const records = this.takeRecords();
      tellObserver(this.runtime ?? (records[0]!.target as NativeNode).runtime, () => this.callback.call(this, records, this));
    }
  }
}

// Before any of the app's modules run: the page's entry imports this file before them, in an app that uses it (`native-build.ts`).
if (__MAIN_THREAD__) {
  defineMissing('MutationObserver', MutationObserver);
}
