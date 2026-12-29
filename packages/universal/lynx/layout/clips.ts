/**
 * A `clip-path` that Lynx can only say for a box of a known size, such as a `polygon()` (`src/shared/clips.ts`). The page
 * writes it in the element's style each time Lynx has laid the box out with another size.
 */
import { clipFor, isClipBySize } from '../../src/shared/clips';
import { hintsAt, importantHintsOf } from '../styles/style-notes';
import { saidIn } from '../tree/native-style';
import type { NativeNode } from '../tree/native-tree';
import { hearSize } from './measured';

export interface Clip {
  shape: string;
  size: readonly [width: number, height: number] | undefined;
  readonly stop: () => void;
}

/** Have `node` clipped as its rules and its own `style` ask, where that goes by its size. */
export function keepClip(node: NativeNode): void {
  const own = saidIn(node.getAttribute('style') ?? '', 'clip-path');
  const shape = own === undefined || importantHintsOf(node)?.clip !== undefined ? hintsAt(node).clip ?? '' : isClipBySize(own) ? own : '';
  const { clip } = node;
  if (shape === (clip?.shape ?? '')) {
    return;
  }
  if (shape === '') {
    clip!.stop();
    node.clip = undefined;
  } else if (clip === undefined) {
    const stop = hearSize(node, ({ width, height }) => {
      const now = node.clip;
      if (now !== undefined && typeof width === 'number' && typeof height === 'number' && (width !== now.size?.[0] || height !== now.size[1])) {
        now.size = [width, height];
        node.showStyle();
      }
    });
    node.clip = { shape, size: undefined, stop };
  } else {
    clip.shape = shape;
  }
  node.showStyle();
}

/** The style of that, which goes after its own. */
export function clipStyle({ shape, size }: Clip): string {
  return size === undefined ? '' : `; clip-path: ${clipFor(shape, ...size)};`;
}
