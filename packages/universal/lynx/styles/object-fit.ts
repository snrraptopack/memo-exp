/**
 * How a picture or a film fills its box: `object-fit` and `object-position`, which Lynx has as attributes of its own
 * elements and not as styles. An element's own `style` counts over its rules.
 */
import { saidIn } from '../tree/native-style';
import type { NativeNode } from '../tree/native-tree';
import { hintsOf, type Hints } from './style-notes';

/** What counts for `node`, with what its own `style` says of these two. */
export function hintsWithFit(node: NativeNode): Hints {
  const hints = node.allClasses === '' ? {} : hintsOf(node);
  const own = node.getAttribute('style');
  if (own === null || !own.includes('object-')) {
    return hints;
  }
  return { ...hints, fit: saidIn(own, 'object-fit') ?? hints.fit, position: saidIn(own, 'object-position') ?? hints.position };
}
