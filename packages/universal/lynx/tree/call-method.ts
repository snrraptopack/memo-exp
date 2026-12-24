import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { placeRest } from '../layout/first-look';
import { flushPage } from './flush';
import type { NativeNode } from './native-tree';

/**
 * Call one of the own methods of a node's Lynx element, once what the current work changes is on the
 * screen: a list scrolled to its new last row must have laid the row out first.
 */
export function callMethod(
  node: NativeNode,
  method: string,
  parameters: Record<string, unknown> | (() => Record<string, unknown>) = {},
  answered: (answer: Record<string, unknown>) => void = () => {},
): void {
  setTimeout(() => {
    if (node.element === undefined || !node.isConnected || isDestroyed()) {
      return;
    }
    if (__AUWLA_HTML__ && /scroll|rect/i.test(method)) {
      // How far it goes, and where things are, depends on all of a list that is still coming in.
      placeRest();
    }
    flushPage();
    __InvokeUIMethod(node.element, method, typeof parameters === 'function' ? parameters() : parameters, ({ code, data }) => {
      if (code === 0) {
        answered((data ?? {}) as Record<string, unknown>);
      }
    });
  }, 0);
}
