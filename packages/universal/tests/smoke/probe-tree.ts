/**
 * Reading the native tree in the smoke tests' checks (`counter-probe.ts`, `todo-probe.ts` and the
 * others), and waiting for what an app's server sends to show (`waitFor`).
 *
 * The checks find nodes by their authored classes, as a reader of the app's markup would, and
 * read what Lynx itself holds: element ids, children and classes.
 */
import type { NativeNode } from '../../lynx/tree/native-tree';

/** Every node under `root`, `root` included, in document order. */
function* descendants(root: NativeNode): Generator<NativeNode> {
  yield root;
  for (const child of root.childNodes) {
    yield* descendants(child);
  }
}

/** The nodes under `root` whose authored class list has `name`. */
export function withClass(root: NativeNode, name: string): NativeNode[] {
  return [...descendants(root)].filter((node) => node.className.split(/\s+/).includes(name));
}

/** The one node under `root` with the class `name`. */
export function oneWithClass(root: NativeNode, name: string): NativeNode {
  const [node, ...others] = withClass(root, name);
  if (node === undefined || others.length > 0) {
    throw new Error(`Expected one node with the class "${name}", found ${others.length + (node === undefined ? 0 : 1)}.`);
  }

  return node;
}

/** The first node under `root` with the tag `tag`. */
export function firstWithTag(root: NativeNode, tag: string): NativeNode {
  const node = [...descendants(root)].find((candidate) => candidate.localName === tag);
  if (node === undefined) {
    throw new Error(`Expected a <${tag}>, found none.`);
  }

  return node;
}

/** A node's text, as Lynx holds it in the raw text elements inside it. */
export function labelOf(node: NativeNode): string {
  return node.textContent;
}

/** The Lynx element's unique id: the same id means the same native view. */
export function elementId(node: NativeNode): number {
  if (node.element === undefined) {
    throw new Error(`<${node.localName}> has no native element.`);
  }

  return __GetElementUniqueID(node.element);
}

/** The unique ids of a native element's children, in Lynx's own order. One that scrolls has them in a box of its own. */
export function nativeChildIds(node: NativeNode): number[] {
  return __GetChildren(node.flow?.inner ?? node.element!).map((child) => __GetElementUniqueID(child));
}

/** The classes Lynx has for a node's element. */
export function nativeClasses(node: NativeNode): string[] {
  return __GetClasses(node.element!);
}

/** Where Lynx laid an element out, in the page's coordinates. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Ask Lynx where it laid `node` out (the `boundingClientRect` UI method). Lynx answers once the
 * layout is done, so this waits for it.
 */
export function boxOf(node: NativeNode): Promise<Box> {
  const element = node.element;
  if (element === undefined) {
    return Promise.reject(new Error(`<${node.localName}> has no native element to measure.`));
  }

  return new Promise((resolve, reject) => {
    __InvokeUIMethod(element, 'boundingClientRect', {}, (result) => {
      if (result.code !== 0) {
        reject(new Error(`Lynx could not measure <${node.localName}>: code ${result.code}.`));
        return;
      }
      const data = result.data as Box;
      resolve({ left: data.left, top: data.top, width: data.width, height: data.height });
    });
  });
}

/** How long a check waits for the server's answer to show before it gives up. */
const PATIENCE = 8000;

/** How often a waiting check looks again. */
const INTERVAL = 50;

/**
 * Wait until `read` gives something, and give that: `read` returns undefined while what it looks
 * for has not shown yet. Fails after `PATIENCE`, saying what it waited for.
 */
export function waitFor<T>(what: string, read: () => T | undefined): Promise<T> {
  const started = Date.now();
  return new Promise<T>((resolve, reject) => {
    const look = () => {
      let value: T | undefined;
      try {
        value = read();
      } catch {
        // Not on the page yet: the screen is still between pages, or the data is on its way.
        value = undefined;
      }

      if (value !== undefined) {
        resolve(value);
      } else if (Date.now() - started > PATIENCE) {
        reject(new Error(`Waited ${PATIENCE} ms for ${what}.`));
      } else {
        setTimeout(look, INTERVAL);
      }
    };
    look();
  });
}
