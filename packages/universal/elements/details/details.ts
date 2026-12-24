/**
 * `<details>` and its `<summary>`, which opens and closes it.
 *
 * Both are boxes as any other tag is (`flow.ts`). What is closed is not in the page at all: `flow.ts` puts in only what
 * `unfolded` gives it.
 */
import { hintsOf } from '../../lynx/styles/style-notes';
import { ancestorsOf } from '../../lynx/tree/ancestors';
import { htmlBox, type NativeKind } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';

export const details: NativeKind = {
  ...htmlBox,
  attributeChanged(node, name) {
    if (name === 'open') {
      unfold(node);
    }
  },
};

/** Whether this is what opens and closes the `<details>` it is in: the first `<summary>` straight in it. */
export function isSummary(node: NativeNode): boolean {
  const { parentNode } = node;
  return node.localName === 'summary' && parentNode?.localName === 'details'
    && parentNode.childNodes.find(({ localName }) => localName === 'summary') === node;
}

/** The children that show: all but those of a closed `<details>`, which shows its `<summary>` alone. */
export function unfolded(node: NativeNode): readonly NativeNode[] {
  return node.localName !== 'details' || node.open
    ? node.shownNodes
    : node.shownNodes.filter((child) => child.isGenerated || isSummary(child));
}

/**
 * The triangle before the words of a `<summary>`. A style takes it away with `list-style: none`, and with any `display`
 * but `list-item`, as in a browser.
 */
export function markerOf(node: NativeNode): readonly string[] | undefined {
  if (!isSummary(node)) {
    return undefined;
  }
  const { marker, display } = hintsOf(node);
  return marker ?? (display === undefined || display === 'none') ? [node.parentNode!.open ? '▾ ' : '▸ '] : undefined;
}

/** Have the `<summary>` of `details` show whether that is open. */
export function showMarker(details: NativeNode): void {
  const summary = details.childNodes.find(isSummary);
  summary?.describe();
  summary?.generate('before');
}

/** Those that were open as their last `toggle` event told of it. */
const toldOpen = new WeakSet<NativeNode>();

/** Those whose `toggle` event is to come. */
const toggling = new Set<NativeNode>();

/** `details` was opened or closed: show what it holds, or only its `<summary>`. The `toggle` event comes a moment later, as on the web. */
function unfold(details: NativeNode): void {
  details.flow?.update();
  if (details.open) {
    closeNamesakes(details);
  }

  if (toggling.has(details)) {
    return;
  }
  toggling.add(details);
  setTimeout(() => {
    toggling.delete(details);
    const wasOpen = toldOpen.has(details);
    if (details.open === wasOpen) {
      return;
    }
    if (wasOpen) {
      toldOpen.delete(details);
    } else {
      toldOpen.add(details);
    }
    const [oldState, newState] = wasOpen ? ['open', 'closed'] : ['closed', 'open'];
    details.runFromPage(() => details.fire('toggle', false, { oldState, newState }));
  }, 0);
}

/** Of several with one name, one is open at a time. */
function closeNamesakes(details: NativeNode): void {
  const name = details.getAttribute('name') ?? '';
  if (name === '' || !details.isConnected) {
    return;
  }
  const page = ancestorsOf(details).at(-1)!;
  for (const other of page.querySelectorAll('details[open]')) {
    if (other !== details && other.getAttribute('name') === name) {
      other.open = false;
    }
  }
}
