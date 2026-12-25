/**
 * Lynx's own `view`, in an app whose styles repeat a background in tiles of a size, `background-size: 3.125% 3.125%`.
 *
 * Lynx rounds a tile to whole pixels and lays the next one that far on, so 32 of them, each a third of a pixel too wide,
 * end ten pixels too late: the lines of a grid stood in the middle of the squares they are around. This view lays each
 * tile where it belongs. The desktop's Lynx does so by itself, and the page needs to do nothing.
 */
import type { NativeElement } from '../element.ts';

export const tiles: NativeElement = {
  name: 'tiles',
  title: 'background-size',
  usedAs: 'tiles',
  behaviors: ['TilesBehavior'],
};
