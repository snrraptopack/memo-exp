/** Boxes that some `@container` goes by the size of: a class for each query while it holds (`src/css/css-containers.ts`). */
import { askedContainers, hintsAt } from '../styles/style-notes';
import type { NativeNode } from '../tree/native-tree';
import { computedStyle } from '../window/computed-style';
import { readQuery } from '../window/media-query';
import { hearSize } from './measured';

/** Have `node` give those in it the classes for its size, if it is such a box. */
export function keepContainer(node: NativeNode): void {
  const { container, containerName = '' } = hintsAt(node);
  if (container !== true) {
    node.sizes?.();
    node.sizes = undefined;
    node.setSizeClasses('');
    return;
  }
  node.sizes ??= hearSize(node, ({ width, height }) => {
    if (typeof width === 'number' && typeof height === 'number') {
      const inside = (...names: readonly string[]) => names.reduce((sum, name) => sum + (Number.parseFloat(computedStyle(node, name)) || 0), 0);
      const room = {
        width: width - inside('padding-left', 'padding-right', 'border-left-width', 'border-right-width'),
        height: height - inside('padding-top', 'padding-bottom', 'border-top-width', 'border-bottom-width'),
      };
      node.setSizeClasses(askedContainers()
        .filter(({ name, query }) => (name === '' || containerName.split(/\s+/).includes(name)) && readQuery(query, room)?.() === true)
        .map(({ className }) => className).join(' '));
    }
  });
}
