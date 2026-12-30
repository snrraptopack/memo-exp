/**
 * The counter app's smoke test, run on the Lynx main thread (`desktop-smoke.js`).
 *
 * A windowless host delivers no taps, so the checks deliver each tap to the element the way Lynx
 * would (`NativeNode.dispatchNative`), then read the labels from the native raw text elements.
 */
import type { NativeNode } from '../../lynx/tree/native-tree';
import { elementId, labelOf, nativeChildIds, nativeClasses, oneWithClass, withClass } from './probe-tree';

interface CounterView {
  readonly id: number;
  /** The id of the count's raw text element, which an update must keep. */
  readonly countTextId: number;
  press(): void;
  labels(): string[];
  classes(): { readonly button: string[] };
}

function inspectCounter(view: NativeNode): CounterView {
  const [count, double] = withClass(view, 'label');
  const button = oneWithClass(view, 'increment');
  if (count === undefined || double === undefined) {
    throw new Error('The counter did not render its two labels.');
  }

  return {
    id: elementId(view),
    countTextId: elementId(count.firstChild!),
    press() {
      button.dispatchNative('click');
    },
    labels() {
      return [labelOf(count), labelOf(double)];
    },
    classes() {
      return { button: nativeClasses(button) };
    },
  };
}

export function exerciseCounters(root: NativeNode) {
  const toggle = oneWithClass(root, 'toggle');
  // The app's children: the toggle, the first counter's slot, and the second counter.
  const [, firstSlot, secondView] = root.childNodes.filter((node) => node.element !== undefined);
  if (firstSlot === undefined || secondView === undefined) {
    throw new Error('The app did not render its toggle, the first counter\'s slot and the second counter.');
  }

  const firstCounter = () => inspectCounter(oneWithClass(firstSlot, 'counter'));
  const first = firstCounter();
  const second = inspectCounter(secondView);
  const initial = [first.labels(), second.labels()];

  first.press();
  const afterFirst = first.labels();
  first.press();
  first.press();
  // The fourth press reaches a disabled button and does nothing.
  first.press();
  const disabled = first.labels();
  const disabledClasses = first.classes().button.includes('aw-disabled');
  const textRetained = firstCounter().countTextId === first.countTextId;

  second.press();
  toggle.dispatchNative('click');
  const firstRemoved = nativeChildIds(firstSlot).length === 0;
  toggle.dispatchNative('click');

  const fresh = firstCounter();
  const remounted = fresh.labels();
  fresh.press();

  // The first counter is back in its slot, between the toggle and the second counter.
  const appChildren = nativeChildIds(root);
  const mountedInOrder = appChildren.length === 3
    && appChildren[1] === elementId(firstSlot)
    && appChildren[2] === second.id
    && nativeChildIds(firstSlot).join() === String(fresh.id);

  return {
    initial,
    afterFirst,
    disabled,
    disabledClasses,
    textRetained,
    firstRemoved,
    freshView: fresh.id !== first.id,
    remounted,
    afterRemountPress: fresh.labels(),
    second: second.labels(),
    mountedInOrder,
  };
}

/** The checks the desktop smoke test asks the counter's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exerciseCounters };
