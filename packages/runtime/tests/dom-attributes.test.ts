import { expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { patchDomProps } from '../src/dom-props';
import { setStyleProperty, setStyleValue } from '../src/dom-values';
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

it('takes a spread `value` that is none away from an element whose value is only an attribute', () => {
  for (const tag of ['progress', 'meter', 'li', 'button', 'data']) {
    const element = document.createElement(tag);
    patchDomProps(element, { value: 3 });
    expect(element.getAttribute('value')).toBe('3');
    patchDomProps(element, { value: undefined });
    expect([tag, element.hasAttribute('value')]).toEqual([tag, false]);
  }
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

it('diffs single-key, multi-key, cssText and cleared style values accurately', () => {
  const element = document.createElement('div');
  setStyleValue(element, { transform: 'translateX(10px)' });
  expect(element.style.getPropertyValue('transform')).toBe('translateX(10px)');
  setStyleValue(element, { transform: 'translateX(20px)' });
  expect(element.style.getPropertyValue('transform')).toBe('translateX(20px)');
  setStyleValue(element, { opacity: 0.5 });
  expect(element.style.getPropertyValue('transform')).toBe('');
  expect(element.style.getPropertyValue('opacity')).toBe('0.5');
  setStyleValue(element, { marginTop: 12, '--accent': 'red', zIndex: 3 });
  expect(element.style.getPropertyValue('opacity')).toBe('');
  expect(element.style.getPropertyValue('margin-top')).toBe('12px');
  expect(element.style.getPropertyValue('--accent')).toBe('red');
  expect(element.style.getPropertyValue('z-index')).toBe('3');
  setStyleValue(element, { marginTop: 12 });
  expect(element.style.getPropertyValue('margin-top')).toBe('12px');
  expect(element.style.getPropertyValue('--accent')).toBe('');
  setStyleValue(element, 'color: blue;');
  expect(element.style.cssText).toContain('blue');
  setStyleValue(element, { transform: 'scale(2)' });
  expect(element.style.getPropertyValue('color')).toBe('');
  expect(element.style.getPropertyValue('transform')).toBe('scale(2)');
  setStyleValue(element, null);
  expect(element.style.getPropertyValue('transform')).toBe('');
});

it('writes and removes single static-key styles via setStyleProperty', () => {
  const element = document.createElement('div');
  setStyleProperty(element, 'transform', 'translate3d(10px, 0px, 0px)');
  expect(element.style.getPropertyValue('transform')).toBe('translate3d(10px, 0px, 0px)');
  setStyleProperty(element, 'width', 48);
  expect(element.style.getPropertyValue('width')).toBe('48px');
  setStyleProperty(element, 'margin-top', 0);
  expect(element.style.getPropertyValue('margin-top')).toBe('0px');
  setStyleProperty(element, 'opacity', 0.5);
  expect(element.style.getPropertyValue('opacity')).toBe('0.5');
  setStyleProperty(element, '--scale', 2);
  expect(element.style.getPropertyValue('--scale')).toBe('2');
  setStyleProperty(element, 'transform', null);
  expect(element.style.getPropertyValue('transform')).toBe('');
  setStyleProperty(element, 'width', undefined);
  expect(element.style.getPropertyValue('width')).toBe('');

  // Fallback for mock elements whose style only exposes cssText.
  const mock = { style: { cssText: '' } } as unknown as Element;
  setStyleProperty(mock, 'margin-left', 16);
  expect((mock as unknown as { style: { cssText: string } }).style.cssText).toContain('margin-left: 16px');
  setStyleProperty(mock, 'margin-left', null);
  expect((mock as unknown as { style: { cssText: string } }).style.cssText).toBe('');
});
