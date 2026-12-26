/**
 * The web's keyframes as Lynx takes them (`lynx/tree/animate.ts`). The motion fixture's smoke check plays
 * them in Lynx itself (`tests/smoke/motion-probe.ts`).
 */
import { expect, it, mock } from 'bun:test';

mock.module('@lynx-js/lynx-runtime/mts', () => ({
  flushElementTree: () => {},
  isDestroyed: () => false,
  onMessage: () => () => {},
  sendMessage: () => {},
}));
const { toLynxKeyframes } = await import('../../lynx/tree/animate');

it('places a list of moments evenly, around the ones that say where they are', () => {
  expect(toLynxKeyframes([{ opacity: 0 }, { opacity: 1 }])).toEqual({ '0%': { opacity: 0 }, '100%': { opacity: 1 } });
  expect(Object.keys(toLynxKeyframes([{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0.5 }, { opacity: 0 }])))
    .toEqual(['0%', '30%', '65%', '100%']);
});

it('spreads each property its own way', () => {
  expect(toLynxKeyframes({ opacity: [0, 1], backgroundColor: ['red', 'green', 'blue'] })).toEqual({
    '0%': { opacity: 0, 'background-color': 'red' },
    '50%': { 'background-color': 'green' },
    '100%': { opacity: 1, 'background-color': 'blue' },
  });
});

it('starts from the element as it is when only the end is given', () => {
  expect(toLynxKeyframes({ opacity: 0 })).toEqual({ '0%': {}, '100%': { opacity: 0 } });
  expect(toLynxKeyframes([{ transform: 'scale(2)', easing: 'ease-in' }]))
    .toEqual({ '0%': {}, '100%': { transform: 'scale(2)', 'animation-timing-function': 'ease-in' } });
});

it('says translate, rotate and scale as the one transform that Lynx knows', () => {
  expect(toLynxKeyframes({ rotate: ['0deg', '90deg'], scale: [1, 2] })).toEqual({
    '0%': { transform: 'rotate(0deg) scale(1)' },
    '100%': { transform: 'rotate(90deg) scale(2)' },
  });
  expect(toLynxKeyframes({ rotate: '90deg' })).toEqual({ '0%': {}, '100%': { transform: 'rotate(90deg)' } });
});

it('keeps what the style of the element moves beside it', () => {
  expect(toLynxKeyframes({ transform: ['scale(1)', 'scale(1.2)'] }, { rotate: '8deg' })).toEqual({
    '0%': { transform: 'rotate(8deg) scale(1)' },
    '100%': { transform: 'rotate(8deg) scale(1.2)' },
  });
  // A transform of the frames takes the place of one in the style, and other styles change nothing.
  expect(toLynxKeyframes({ transform: ['none', 'scale(2)'] }, { transform: 'scale(3)' })).toEqual({ '0%': { transform: 'none' }, '100%': { transform: 'scale(2)' } });
  expect(toLynxKeyframes({ opacity: [0, 1] }, { rotate: '8deg' })).toEqual({ '0%': { opacity: 0 }, '100%': { opacity: 1 } });
});
