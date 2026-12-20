import type { ElementRef, ViewElementRef } from '@lynx-js/type-element-api';

export function createView(pageId: number, className: string): ViewElementRef {
  const element = __CreateView(pageId);
  __SetClasses(element, className);
  return element;
}

/** Keep the text node so updates can go directly to the existing label. */
export function createText(pageId: number, value: string) {
  const element = __CreateText(pageId);
  const content = __CreateRawText(value);
  __AppendElement(element, content);

  return {
    element,
    currentText(): unknown {
      return __GetAttributeByName(content, 'text');
    },
    setText(next: string): void {
      __SetAttribute(content, 'text', next);
    },
  };
}

export function createPressable(pageId: number, child: ElementRef, onPress: () => void) {
  const element = createView(pageId, 'pressable');
  __AppendElement(element, child);

  let enabled = true;
  let disposed = false;
  const options = {};

  function press(): void {
    if (enabled && !disposed) {
      onPress();
    }
  }

  __AddEventListener(element, 'tap', press, options);

  return {
    element,
    press,
    setDisabled(disabled: boolean): void {
      enabled = !disabled;
      __SetClasses(element, disabled ? 'pressable disabled' : 'pressable');
    },
    dispose(): void {
      if (disposed) {
        return;
      }

      // Native input may already be queued when its view is removed.
      disposed = true;
      __RemoveEventListener(element, 'tap', press, options);
    },
  };
}
