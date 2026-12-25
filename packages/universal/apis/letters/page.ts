/**
 * The letters of a desktop's fonts, for words on a `<canvas>` (`elements/canvas/words.ts`). Android's canvas draws words itself,
 * so there the host has none of this.
 */
import { fontFrom } from '../../elements/canvas/context';
import { fontPending } from '../../elements/canvas/words';

/** What a context draws with until the app says another. Most apps only give it another size. */
const FIRST_FONT = '10px sans-serif';

export function installLetters(): void {
  // On its way while the page is made, so that the first words need not wait for long.
  void fontPending(fontFrom(FIRST_FONT)!, ' ');
}
