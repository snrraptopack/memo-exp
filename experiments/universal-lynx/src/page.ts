import { flushElementTree, onDestroy, onRenderPage, onUpdateData, sendMessage } from '@lynx-js/lynx-runtime/mts';
import { bindPage } from '@lynx-js/lynx-runtime/bts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { mountCounter } from './mount-counter';
import './page.css';

function removeCounterTree(parent: ElementRef, element: ElementRef): void {
  const children = __GetChildren(element);
  for (const child of children) {
    removeCounterTree(element, child);
  }

  if (children.length > 0) {
    // Commit the child removals while this node still belongs to the layout tree.
    flushElementTree();
  }

  __RemoveElement(parent, element);
}

function startPage(): void {
  const page = __CreatePage('0', 0);
  const pageId = __GetElementUniqueID(page);
  __SetClasses(page, 'page');

  onRenderPage(() => {
    let first = mountCounter(pageId);
    const second = mountCounter(pageId);
    __AppendElement(page, first.view);
    __AppendElement(page, second.view);

    const stopProbe = onUpdateData<{ exercise?: boolean }>((data) => {
      if (data.exercise !== true) {
        return;
      }

      const initialTextId = first.textId();

      // Exercise the listener on the real engine. Synthetic event dispatch
      // does not reach the tap listener on this windowless Lynxtron version.
      first.press();
      const afterFirst = first.labels();
      first.press();
      first.press();
      first.press();
      const labels = first.labels();
      const textRetained = first.textId() === initialTextId;

      const retired = first;
      retired.dispose();
      retired.press();
      const afterDisposal = retired.labels();
      removeCounterTree(page, retired.view);

      first = mountCounter(pageId);
      __InsertElementBefore(page, first.view, second.view);
      flushElementTree();

      const mountedIds = __GetChildren(page).map((child) => __GetElementUniqueID(child));
      const mountedInOrder = mountedIds.length === 2
        && mountedIds[0] === __GetElementUniqueID(first.view)
        && mountedIds[1] === __GetElementUniqueID(second.view);

      sendMessage('counter-probe', {
        afterFirst,
        afterDisposal,
        second: second.labels(),
        labels,
        textRetained,
        remounted: first.labels(),
        mountedInOrder,
      });
    });

    onDestroy(() => {
      stopProbe();
      first.dispose();
      second.dispose();
    });
  });
}

if (__MAIN_THREAD__) {
  if (typeof globalThis.queueMicrotask !== 'function') {
    // PrimJS supplies Promise jobs without the browser's queueMicrotask API.
    // Auwla uses this hook to recover abandoned component build scopes.
    globalThis.queueMicrotask = (run) => {
      void Promise.resolve().then(run);
    };
  }

  startPage();
} else if (__BACKGROUND__) {
  const page = bindPage();
  page.onMessage('counter-probe', (result) => {
    NativeModules.bridge?.send('counter-probe', result);
  });
}
