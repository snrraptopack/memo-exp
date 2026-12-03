/**
 * `convertShown` (`src/render-value.ts`) and `convertToText` (`src/setters.ts`): a site's value
 * is converted inside its computation, as the site would show it.
 */
import { expect, it } from 'bun:test';
import { convertShown, convertToText, createComputation, createRenderValue, trackRead } from '../src';

it('turns what a text slot shows as text into text, keeping markup and primitives', () => {
  const own = { toString: () => 'own' };
  expect(convertShown(own)).toBe('own');
  expect(convertShown({ [Symbol.toPrimitive]: () => 'primitive' })).toBe('primitive');
  expect(convertShown(new (class { toString() { return 'instance'; } })())).toBe('instance');
  expect(convertShown({ a: 1 })).toBe('[object Object]');
  let reads = 0;
  expect(convertShown({ get toString() { reads++; return () => 'x'; } })).toBe('x');
  expect(reads).toBe(1);
  const markup = createRenderValue({ mount: () => { throw new Error('not mounted'); } }, []);
  for (const value of [markup, null, undefined, 3, 'text', true]) expect(convertShown(value)).toBe(value);
});

it("converts an array's items, as the slot shows them one by one", () => {
  expect(convertShown([1, { toString: () => 'b' }])).toEqual([1, 'b']);
  expect(convertShown([1, 'two'])).toEqual([1, 'two']);
});

it('reads each item once, and the slot shows the copy, so an index getter never runs again', () => {
  let reads = 0;
  const items: unknown[] = [1];
  Object.defineProperty(items, 0, { get: () => ++reads, enumerable: true });
  const shown = convertShown(items) as unknown[];
  expect(shown).not.toBe(items);
  expect(shown).toEqual([1]);
  expect(reads).toBe(1);
});

it('leaves an array holding itself to the slot, without looping', () => {
  const items: unknown[] = [{ toString: () => 'b' }];
  items.push(items);
  const shown = convertShown(items) as unknown[];
  expect(shown[0]).toBe('b');
  expect(shown[1]).toBe(items);
});

it('writes an attribute value as String does: its own toString, a cycle, a getter read once', () => {
  const items: unknown[] = [1];
  (items as { toString: () => string }).toString = () => 'own';
  expect(convertToText(items)).toBe('own');
  const cycle: unknown[] = [1];
  cycle.push(cycle);
  expect(convertToText(cycle)).toBe('1,');
  let reads = 0;
  expect(convertToText({ get toString() { reads++; return () => 'x'; } })).toBe('x');
  expect(reads).toBe(1);
  for (const value of [null, undefined, false, 3, 'text']) expect(convertToText(value)).toBe(value);
});

it('runs the conversion inside the running computation, which collects what it reads', () => {
  let version = 0;
  const box = { toString: () => String(trackRead(() => version, version)) };
  const computation = createComputation();
  computation.begin();
  expect(convertShown(box)).toBe('0');
  computation.end();
  expect(computation.changed()).toBe(false);
  version++;
  expect(computation.changed()).toBe(true);
});
