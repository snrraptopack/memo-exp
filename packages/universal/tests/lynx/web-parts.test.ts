/** Small parts of what a native page has of a browser: a slider's steps (`range.ts`) and selectors (`select.ts`). */
import { expect, it } from 'bun:test';
import { middleOf, valueInRange } from '../../elements/form/range';
import { matcher } from '../../lynx/tree/select';

const limits = (min: string | null, max: string | null, step: string | null) => ({ min, max, step });

it('keeps a slider within its limits and on its steps', () => {
  expect(valueInRange(15.4, limits('13', '19', '1'))).toBe(15);
  expect(valueInRange(100, limits('13', '19', '1'))).toBe(19);
  expect(valueInRange(-3, limits(null, null, null))).toBe(0);
  // The last step that fits, and no farther.
  expect(valueInRange(10, limits('0', '10', '4'))).toBe(8);
  expect(valueInRange(0.31, limits('0', '1', '0.1'))).toBe(0.3);
  expect(valueInRange(0.123, limits('0', '1', 'any'))).toBe(0.123);
  expect(middleOf(limits('10', '20', null))).toBe(15);
});

it('finds elements by tag, class, id and attribute', () => {
  const plain = { classList: { contains: (_name: string) => false }, getAttribute: (_name: string) => null };
  const nav = { ...plain, localName: 'nav', parentNode: null };
  const element = {
    localName: 'button',
    parentNode: { ...plain, localName: 'div', classList: { contains: (name: string) => name === 'bar' }, parentNode: nav },
    classList: { contains: (name: string) => ['primary', 'big'].includes(name) },
    getAttribute: (name: string) => ({ id: 'send', 'data-kind': 'a b' } as Record<string, string>)[name] ?? null,
  };
  for (const selector of ['button', '*', '.primary', 'button.big.primary', '#send', '[data-kind]', '[data-kind="a b"]', 'audio, button']) {
    expect(matcher(selector)(element)).toBe(true);
  }
  for (const selector of ['audio', '.small', 'button.small', '#other', '[data-kind=a]', '[title]']) {
    expect(matcher(selector)(element)).toBe(false);
  }
  for (const [selector, isOne] of Object.entries({
    '.bar button': true, 'nav button': true, 'nav > button': false, 'nav > .bar > button': true, 'nav>.bar>.primary': true, 'nav   > .bar   .big': true,
    '.other button': false, 'button nav': false, 'nav .bar .bar button': false, 'p, nav .big': true,
    '[data-kind^="a "]': true, '[data-kind$=b]': true, "[data-kind*=' ']": true, '[data-kind~=b]': true, '[data-kind^=b]': false, '[data-kind="a, b"]': false,
  })) {
    expect([selector, matcher(selector)(element)]).toEqual([selector, isOne]);
  }
  expect(() => matcher('ul + li')).toThrow('"ul + li" asks for more');
  expect(() => matcher('ul >')).toThrow('asks for more');
  expect(() => matcher('')).toThrow('asks for more');
});
