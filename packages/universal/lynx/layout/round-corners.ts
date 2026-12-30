/**
 * Smooth corners for a pill or a circle with an edge, on the desktop.
 *
 *     .chip { border-radius: 999px; border: 1px solid }
 *
 * Its Lynx smooths the edge of a shape only where it draws that as a whole, and for that all four corners must be just as
 * round. A radius larger than the box has room for is made to fit there, one side after the other, and with an edge around
 * the box they came out some millionths apart: at one height the chip was smooth, and a pixel taller it had steps. A radius
 * that fits is left alone. So the page works it out for the size that Lynx has laid the box out with.
 */
import { edgeIn, mayBeFull, radiusFor } from '../../src/shared/round-corners';
import { hintsAt, importantHintsOf, valueAt } from '../styles/style-notes';
import { saidIn } from '../tree/native-style';
import type { NativeNode } from '../tree/native-tree';
import { hearSize } from './measured';

export interface RoundBox {
  corners: string;
  /** The radius that fits, in pixels. Undefined where its own does. */
  radius: number | undefined;
  size: readonly [width: number, height: number] | undefined;
  readonly stop: () => void;
}

/** The radius that `node` asks for, if that may be more than fits and there is an edge around it. */
function cornersOf(node: NativeNode): string {
  const own = node.getAttribute('style') ?? '';
  const hints = hintsAt(node);
  const ownEdge = saidIn(own, 'border');
  if (ownEdge === undefined ? hints.edge !== true : edgeIn('border', ownEdge) !== true) {
    return '';
  }
  const said = importantHintsOf(node)?.corners ?? saidIn(own, 'border-radius') ?? hints.corners ?? '';
  const corners = said.includes('var(') ? valueAt(said, node) ?? '' : said;
  return mayBeFull(corners) ? corners : '';
}

/** Have the corners of `node` fit its size, where its rules or its own `style` ask for more. */
export function keepCorners(node: NativeNode): void {
  const corners = cornersOf(node);
  const { roundBox } = node;
  if (corners === (roundBox?.corners ?? '')) {
    return;
  }
  if (corners === '') {
    roundBox!.stop();
    node.roundBox = undefined;
    node.showStyle();
  } else if (roundBox === undefined) {
    const stop = hearSize(node, ({ width, height }) => {
      const box = node.roundBox;
      if (box !== undefined && typeof width === 'number' && typeof height === 'number') {
        box.size = [width, height];
        fit(node, box);
      }
    });
    node.roundBox = { corners, radius: undefined, size: undefined, stop };
  } else {
    roundBox.corners = corners;
    fit(node, roundBox);
  }
}

function fit(node: NativeNode, box: RoundBox): void {
  const radius = box.size === undefined ? undefined : radiusFor(box.corners, ...box.size);
  if (radius !== box.radius) {
    box.radius = radius;
    node.showStyle();
  }
}

/** The style of that, which goes after its own. */
export function cornerStyle({ radius }: RoundBox): string {
  return radius === undefined ? '' : `; border-radius: ${Math.round(radius * 100) / 100}px;`;
}
