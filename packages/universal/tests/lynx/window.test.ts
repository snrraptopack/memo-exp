/**
 * `window` and what hangs on it (`lynx/window/`): that it is there as in a browser, what `getComputedStyle` says, what a
 * `transform` does to a place, and the names for the kinds of nodes. What the device says of itself is in `device.test.ts`.
 */
import { afterAll, afterEach, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { computedStyle, getComputedStyle, type StyledElement } from '../../lynx/window/computed-style';
import { noteTitle, onDocumentTitle, pageDocument } from '../../lynx/window/document';
import { moved, readTransform, writeMatrix } from '../../lynx/window/transforms';
import { NativeStyle, styleByName } from '../../lynx/tree/native-style';
import { setLinkOpener } from '../../lynx/pages/open-link';
import { installWindow } from '../../lynx/window/window';

const scope = globalThis as unknown as Record<string, unknown>;
const before = new Set(Object.getOwnPropertyNames(scope));
installWindow();
afterAll(() => {
  for (const name of Object.getOwnPropertyNames(scope)) {
    if (!before.has(name)) {
      delete scope[name];
    }
  }
});
afterEach(unstubAllGlobals);

it('has a window, which is the global object, and a document in it', () => {
  // As libraries ask for them, and keep them.
  expect([typeof window, typeof document]).toEqual(['object', 'object']);
  const kept = window;
  expect(kept as unknown).toBe(globalThis);
  expect([kept.document, document.defaultView, window.parent] as unknown[]).toEqual([pageDocument, globalThis, globalThis]);
  expect(kept.setTimeout).toBe(setTimeout);
  expect([document.nodeType, document.nodeName, document.readyState]).toEqual([9, '#document', 'complete']);
  // What there is not says so, instead of throwing.
  expect((window as unknown as Record<string, unknown>)['indexedDB']).toBeUndefined();
});

it('gives the title that a <head> sets, and tells the host of one that code sets', () => {
  const told: string[] = [];
  onDocumentTitle((title) => told.push(title));
  noteTitle('Notes');
  expect(document.title).toBe('Notes');
  document.title = '3 new';
  expect([document.title, told]).toEqual(['3 new', ['3 new']]);
  noteTitle(null);
  expect(document.title).toBe('');
});

it('goes to another site by `document.location` without a server, and says what is wrong with a path', () => {
  const opened: string[] = [];
  setLinkOpener((url) => opened.push(url));
  const there = pageDocument as { location: unknown };
  stubGlobal('location', undefined);
  there.location = 'https://example.com/help';
  expect(opened).toEqual(['https://example.com/help']);
  expect(() => { there.location = '/help'; }).toThrow('no server');
  setLinkOpener(null);
});

/** An element with this `style`, of which Lynx says `lynx`. */
function styled(style: string, lynx: Readonly<Record<string, string>> = {}): StyledElement {
  stubGlobal('__GetComputedStyleByKey', (_element: unknown, name: string) => {
    if (name === 'transform-origin') {
      throw new Error('Lynx ends the app here.');
    }
    return lynx[name] ?? '';
  });
  return { element: {} as StyledElement['element'], style: styleByName(new NativeStyle(style, () => {})), offsetWidth: 200, offsetHeight: 50 };
}

it('says how an element looks, by the names of its fields and by those of CSS', () => {
  const style = getComputedStyle(styled('', { 'background-color': 'rgb(255, 215, 0)', 'padding-left': '7.999998px', '--tone': '5px' }));
  expect([style.backgroundColor, style.getPropertyValue('background-color')]).toEqual(['rgb(255, 215, 0)', 'rgb(255, 215, 0)']);
  expect([style.paddingLeft, style.getPropertyValue('--tone')]).toEqual(['8px', '5px']);
  // What nobody knows is empty, and what is not set is as in a browser.
  expect([style.display, style.transform, style.filter]).toEqual(['', 'none', 'none']);
  expect(getComputedStyle(styled('opacity: 0.5'), '::before').opacity).toBe('');
});

it('says what code has just set, which Lynx knows only at the next frame', () => {
  const lynx = { opacity: '1', width: '80px', transform: '' };
  expect(computedStyle(styled('opacity: 0.4', lynx), 'opacity')).toBe('0.4');
  expect(computedStyle(styled('transform: translateX(50%) rotate(90deg)', lynx), 'transform')).toBe('matrix(0, 1, -1, 0, 100, 0)');
  expect(computedStyle(styled('background-color: rgba(255, 0, 0, 0.5)', { 'background-color': 'rgb(0, 0, 255)' }), 'background-color')).toBe('rgba(255, 0, 0, 0.5)');
  expect(computedStyle(styled('color: hsl(200, 80%, 50%)', { color: 'rgb(0, 0, 255)' }), 'color')).toBe('hsl(200, 80%, 50%)');
  expect(computedStyle(styled('filter: blur(4px)', { filter: 'none' }), 'filter')).toBe('blur(4px)');
  // What depends on what is around is for Lynx to work out.
  expect(computedStyle(styled('color: var(--ink)', { color: 'rgb(0, 0, 255)' }), 'color')).toBe('rgb(0, 0, 255)');
  expect(computedStyle(styled('color: currentColor', { color: 'rgb(0, 0, 255)' }), 'color')).toBe('rgb(0, 0, 255)');
  expect(computedStyle(styled('width: calc(1px + 2px)', lynx), 'width')).toBe('80px');
  expect(computedStyle(styled('transform: inherit', { transform: 'matrix(2, 0, 0, 2, 0, 0)' }), 'transform')).toBe('matrix(2, 0, 0, 2, 0, 0)');
  expect(computedStyle(styled('width: 50%', lynx), 'width')).toBe('80px');
  expect(computedStyle(styled('width: 2em', lynx), 'width')).toBe('80px');
});

it('tells a rotate of the style from its transform, as a library adds the two up', () => {
  const lynx = { transform: 'matrix(0, 1, -1, 0, 0, 0)' };
  const own = styled('rotate: 90deg', lynx);
  expect(['translate', 'rotate', 'scale', 'transform'].map((name) => computedStyle(own, name))).toEqual(['none', '90deg', 'none', 'none']);
  // One that a class sets is known as a part of the transform.
  expect(['rotate', 'transform'].map((name) => computedStyle(styled('', lynx), name))).toEqual(['none', 'matrix(0, 1, -1, 0, 0, 0)']);
});

it('never asks Lynx for transform-origin, and never for what it answers otherwise than CSS', () => {
  expect(computedStyle(styled(''), 'transform-origin')).toBe('100px 25px');
  expect(computedStyle(styled('transform-origin: 0 0'), 'transform-origin')).toBe('0px 0px');
  const at = (origin: string) => computedStyle(styled(`transform-origin: ${origin}`), 'transform-origin');
  expect(['left top', 'top left', 'bottom', 'right', '25% 10px', '10px 0 4px', '2em 0'].map(at)).toEqual(['0px 0px', '0px 0px', '100px 50px', '200px 25px', '50px 10px', '10px 0px', '2em 0']);
  // Lynx says where it is on the screen.
  expect(computedStyle(styled('', { top: '78px' }), 'top')).toBe('');
});

it('does not say that a color is whole or gone when Lynx has lost how much of it there is', () => {
  expect(computedStyle(styled('', { 'background-color': 'argb(0, 0, 0, 0)' }), 'background-color')).toBe('rgba(0, 0, 0, 0)');
  expect(computedStyle(styled('', { 'background-color': 'argb(255, 0, 0, 0)' }), 'background-color')).toBe('');
  expect(computedStyle(styled('background-color: rgba(255, 0, 0, 0.5)', { 'background-color': 'argb(255, 0, 0, 0)' }), 'background-color'))
    .toBe('rgba(255, 0, 0, 0.5)');
});

it('reads a transform as a browser does', () => {
  const read = (transform: string) => {
    const matrix = readTransform(transform, 200, 50);
    return matrix === undefined ? undefined : writeMatrix(matrix);
  };
  expect(read('none')).toBe('matrix(1, 0, 0, 1, 0, 0)');
  expect(read('translate(10px, 50%) scale(2)')).toBe('matrix(2, 0, 0, 2, 10, 25)');
  expect(read('scale(2) translate(10px, 5px)')).toBe('matrix(2, 0, 0, 2, 20, 10)');
  expect(read('rotate(0.25turn)')).toBe('matrix(0, 1, -1, 0, 0, 0)');
  expect(read('rotate(100grad) skewX(45deg)')).toBe('matrix(0, 1, -1, 1, 0, 0)');
  expect(read('matrix3d(2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 1, 0, 7, 8, 0, 1)')).toBe('matrix(2, 0, 0, 3, 7, 8)');
  expect(['rotateY(40deg)', 'translateX(2em)', 'inherit', 'translateX(10px) bogus'].map(read)).toEqual([undefined, undefined, undefined, undefined]);
});

it('knows where a box is once a transform has moved it about its middle', () => {
  const box = { left: 100, top: 50, width: 80, height: 20 };
  const at = (transform: string) => Object.values(moved(box, readTransform(transform, 80, 20)!, 140, 60)).map(Math.round);
  expect(at('translate(30px, 5px)')).toEqual([130, 55, 80, 20]);
  expect(at('scale(2)')).toEqual([60, 40, 160, 40]);
  expect(at('rotate(90deg)')).toEqual([130, 20, 20, 80]);
});

it('says which styles there are, by either name', () => {
  const style = styleByName(new NativeStyle('', () => {}));
  expect(['transform', 'backgroundColor', 'background-color', 'cssText'].map((name) => name in style)).toEqual([true, true, true, true]);
  expect(['WebkitTransform', 'mixBlendMode', 'perspective'].map((name) => name in style)).toEqual([false, false, false]);
});

it('tells the kinds of nodes apart by the names a browser has', () => {
  const [input, circle, text] = [
    { nodeType: 1, localName: 'input', namespaceURI: 'http://www.w3.org/1999/xhtml' },
    { nodeType: 1, localName: 'circle', namespaceURI: 'http://www.w3.org/2000/svg' },
    { nodeType: 3 },
  ];
  const are = (node: unknown) => [Node, Element, HTMLElement, SVGElement, HTMLInputElement, HTMLButtonElement, Text].map((kind) => node instanceof kind);
  expect(are(input)).toEqual([true, true, true, false, true, false, false]);
  expect(are(circle)).toEqual([true, true, false, true, false, false, false]);
  expect(are(text)).toEqual([true, false, false, false, false, false, true]);
  expect(are({ localName: 'input' })).toEqual(Array(7).fill(false));
  expect(document instanceof Document).toBe(true);
  expect(() => new (HTMLElement as unknown as new () => unknown)()).toThrow('document.createElement()');
});
