import { flushElementTree, onDestroy, onRenderPage, onUpdateData, sendMessage } from '@lynx-js/lynx-runtime/mts';
import { bindPage } from '@lynx-js/lynx-runtime/bts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { createPressable, createText, createView } from './elements';
import './page.css';

function createCounter(pageId: number) {
  const view = createView(pageId, 'counter');
  const countText = createText(pageId, 'Count 0');
  const doubleText = createText(pageId, 'Double 0');
  const label = createText(pageId, 'Increment');
  let count = 0;

  // Explicit updates exercise the host API ahead of compiler integration.
  function increment(): void {
    count++;
    countText.setText(`Count ${count}`);
    doubleText.setText(`Double ${count * 2}`);
    button.setDisabled(count >= 3);
    flushElementTree();
  }

  const button = createPressable(pageId, label.element, increment);
  __AppendElement(view, countText.element);
  __AppendElement(view, doubleText.element);
  __AppendElement(view, button.element);

  return {
    view,
    button,
    labels() {
      return [countText.currentText(), doubleText.currentText()];
    },
    count() {
      return count;
    },
  };
}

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
    let first = createCounter(pageId);
    const second = createCounter(pageId);
    __AppendElement(page, first.view);
    __AppendElement(page, second.view);

    const stopProbe = onUpdateData<{ exercise?: boolean }>((data) => {
      if (data.exercise !== true) {
        return;
      }

      // Exercise the listener on the real engine. Synthetic event dispatch
      // does not reach the tap listener on this windowless Lynxtron version.
      first.button.press();
      const firstTap = first.count();
      first.button.press();
      first.button.press();
      first.button.press();
      const afterDisabled = first.count();
      const labels = first.labels();

      const retired = first;
      retired.button.setDisabled(false);
      retired.button.dispose();
      removeCounterTree(page, retired.view);
      retired.button.press();

      first = createCounter(pageId);
      __InsertElementBefore(page, first.view, second.view);
      flushElementTree();

      const mountedIds = __GetChildren(page).map((child) => __GetElementUniqueID(child));
      const mountedInOrder = mountedIds.length === 2
        && mountedIds[0] === __GetElementUniqueID(first.view)
        && mountedIds[1] === __GetElementUniqueID(second.view);

      sendMessage('counter-probe', {
        firstTap,
        afterDisabled,
        afterDisposal: retired.count(),
        second: second.count(),
        labels,
        remounted: first.labels(),
        mountedInOrder,
      });
    });

    onDestroy(() => {
      stopProbe();
      first.button.dispose();
      second.button.dispose();
    });
  });
}

if (__MAIN_THREAD__) {
  startPage();
} else if (__BACKGROUND__) {
  const page = bindPage();
  page.onMessage('counter-probe', (result) => {
    NativeModules.bridge?.send('counter-probe', result);
  });
}
