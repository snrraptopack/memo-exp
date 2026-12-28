import { expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { patchDomProps } from '../src/dom-props';
import { setAttributeValue } from '../src/setters';

const document = new Window().document as unknown as Document;

for (const namespace of ['http://www.w3.org/1999/xhtml', 'http://www.w3.org/2000/svg']) {
  it(`keeps ARIA booleans as text in ${namespace} attribute sites`, () => {
    const element = document.createElementNS(namespace, 'button');
    for (const [value, expected] of [
      [false, 'false'], [true, 'true'], [undefined, null], [false, 'false'], [null, null],
    ] as const) {
      setAttributeValue(element, 'aria-pressed', value);
      expect(element.getAttribute('aria-pressed')).toBe(expected);
    }
  });
}

it('writes a spread `autoFocus` and `autoPlay` as attributes, for no element has such a property', () => {
  const film = document.createElement('video');
  patchDomProps(film, { autoPlay: true, autoFocus: true });
  expect([film.getAttribute('autoplay'), film.getAttribute('autofocus')]).toEqual(['', '']);
  patchDomProps(film, { autoPlay: false });
  expect([film.hasAttribute('autoplay'), film.hasAttribute('autofocus')]).toEqual([false, false]);
});

it('retains HTML presence booleans and textual true for other attributes', () => {
  const element = document.createElement('input');
  setAttributeValue(element, 'disabled', true);
  expect(element.getAttribute('disabled')).toBe('');
  setAttributeValue(element, 'disabled', false);
  expect(element.hasAttribute('disabled')).toBe(false);
  setAttributeValue(element, 'data-ready', true);
  expect(element.getAttribute('data-ready')).toBe('true');
  // `download={true}` must not name the file "true".
  setAttributeValue(element, 'download', true);
  expect(element.getAttribute('download')).toBe('');
  setAttributeValue(element, 'download', 'a.txt');
  expect(element.getAttribute('download')).toBe('a.txt');
  setAttributeValue(element, 'data-ready', false);
  expect(element.hasAttribute('data-ready')).toBe(false);
});
