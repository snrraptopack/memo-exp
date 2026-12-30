/** The colors of `<input type="color">` (`elements/form/color-field.ts`). The sheet it opens is looked at in Lynxtron. */
import { expect, it } from 'bun:test';
import { colorValue, toHex, toHueColor } from '../../elements/form/color-field';

it('has the value a browser gives', () => {
  expect(colorValue('#B85D43')).toBe('#b85d43');
  expect(colorValue('red')).toBe('#000000');
  expect(colorValue(null)).toBe('#000000');
});

it('takes a color apart for the sliders, and puts it together again', () => {
  expect(toHueColor('#ff0000')).toEqual({ hue: 0, strength: 100, lightness: 50 });
  for (const hex of ['#000000', '#ffffff', '#b85d43', '#2d4739', '#1a73e8', '#808080', '#ff00fe']) {
    expect(toHex(toHueColor(hex))).toBe(hex);
  }
});
