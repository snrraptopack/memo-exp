import type { NativeNode } from './native-tree';

function inspectCounter(view: NativeNode | undefined) {
  const [countLabel, doubleLabel, button] = view?.childNodes ?? [];
  const count = countLabel?.firstChild;
  const double = doubleLabel?.firstChild;
  if (view?.element === undefined || count?.element === undefined
    || double?.element === undefined || button?.control === undefined) {
    throw new Error('The shared counter did not render the expected labels and control.');
  }

  return {
    id: __GetElementUniqueID(view.element),
    textId: __GetElementUniqueID(count.element),
    press: button.control.press,
    labels(): string[] {
      return [count.data, double.data];
    },
  };
}

export function exerciseCounters(root: NativeNode) {
  const [toggle, firstSlot, secondView] = root.childNodes.filter((node) => node.element !== undefined);
  if (root.element === undefined || toggle?.control === undefined || firstSlot?.element === undefined) {
    throw new Error('The shared app did not render its toggle and counter slot.');
  }

  const firstCounter = () => inspectCounter(firstSlot.childNodes.find((node) => node.element !== undefined));
  const first = firstCounter();
  const second = inspectCounter(secondView);
  const initial = [first.labels(), second.labels()];

  // Synthetic event dispatch misses the tap listener in windowless Lynxtron.
  // Call the registered handlers on the Lynx main thread and read native nodes.
  first.press();
  const afterFirst = first.labels();
  first.press();
  first.press();
  first.press();
  const disabled = first.labels();
  const textRetained = firstCounter().textId === first.textId;

  second.press();
  toggle.control.press();
  const firstRemoved = __GetChildren(firstSlot.element).length === 0;
  toggle.control.press();

  const fresh = firstCounter();
  const remounted = fresh.labels();
  fresh.press();

  const appChildren = __GetChildren(root.element).map((child) => __GetElementUniqueID(child));
  const firstChildren = __GetChildren(firstSlot.element).map((child) => __GetElementUniqueID(child));
  const mountedInOrder = appChildren.length === 3
    && appChildren[1] === __GetElementUniqueID(firstSlot.element)
    && appChildren[2] === second.id
    && firstChildren.length === 1
    && firstChildren[0] === fresh.id;

  return {
    initial,
    afterFirst,
    disabled,
    textRetained,
    firstRemoved,
    freshView: fresh.id !== first.id,
    remounted,
    afterRemountPress: fresh.labels(),
    second: second.labels(),
    mountedInOrder,
  };
}
