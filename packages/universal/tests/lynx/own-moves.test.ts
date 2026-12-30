/** `translate`, `rotate` and `scale` in an element's own `style` (`lynx/styles/own-moves.ts`). */
import { expect, it } from 'bun:test';
import { movesIn, withOwnMoves } from '../../lynx/styles/own-moves';

it('gives one transform for the four, and leaves any other style as it is', () => {
  expect(withOwnMoves('color: red; rotate: 6deg; transform: scale(2); scale: 1.5')).toBe('color: red; transform: rotate(6deg) scale(1.5) scale(2);');
  expect(withOwnMoves('transform: scale(2); transform-origin: 0 0')).toBe('transform: scale(2); transform-origin: 0 0');
  expect(withOwnMoves('--my-scale: 2; width: 4px')).toBe('--my-scale: 2; width: 4px');
  expect(withOwnMoves('transition: rotate 0.2s, opacity 1s')).toBe('transition: transform 0.2s, opacity 1s');
});

it('reads them', () => {
  expect(movesIn('rotate:6deg;transform: scale(2)')).toEqual({ rotate: '6deg', transform: 'scale(2)' });
  expect(movesIn('--rotate: 2deg')).toEqual({});
});
