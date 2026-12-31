/** The `WeakMap` of Lynx's main thread (`lynx/web-platform/weak-map.ts`). That it lets go of its keys shows only in PrimJS. */
import { makeStore, makeStoresWith } from '@auwla/runtime';
import { expect, it } from 'bun:test';
import { madeForPage, PageWeakMap, pageBegins } from '../../lynx/web-platform/weak-map';

it('is a WeakMap to the code that uses it', () => {
  const key = {};
  const other = () => {};
  const map = new PageWeakMap<object, unknown>([[key, 'words'], [other, { some: 1 }]]);
  expect([map.get(key), map.get(other), map.has(key), map.has({}), map.get({})]).toEqual(['words', { some: 1 }, true, false, undefined]);

  // From a word to an object and back, and gone and there again.
  const held = { key };
  expect(map.set(key, held)).toBe(map);
  expect(map.get(key)).toBe(held);
  map.set(key, undefined);
  expect([map.has(key), map.get(key)]).toEqual([true, undefined]);
  map.set(key, held);
  expect([map.delete(key), map.delete(key), map.has(key), map.get(key)]).toEqual([true, false, false, undefined]);
  map.set(key, held).set(key, other);
  expect(map.get(key)).toBe(other);

  expect(() => map.set('text' as never, held)).toThrow(TypeError);
  expect([map instanceof PageWeakMap, new WeakMap() instanceof PageWeakMap, {} instanceof PageWeakMap]).toEqual([true, true, false]);
  expect(Object.prototype.toString.call(map)).toBe('[object WeakMap]');
});

it('keeps apart what two maps have for one key, and shows nothing of it on the key', () => {
  const key = Object.freeze({ own: 1 });
  const traps: string[] = [];
  const proxy = new Proxy({}, new Proxy({}, { get: (_target, trap) => { traps.push(String(trap)); return undefined; } }));
  const [first, second] = [new PageWeakMap<object, object>(), new PageWeakMap<object, object>()];
  const [one, two] = [{ one: 1 }, { two: 2 }];
  first.set(key, one).set(proxy, one);
  second.set(key, two);
  expect([first.get(key), second.get(key), first.get(proxy), second.get(proxy)]).toEqual([one, two, one, undefined]);
  expect([Reflect.ownKeys(key), traps]).toEqual([['own'], []]);
});

it("is the engine's own once the app is on the page, as such a map may go before its keys", () => {
  pageBegins();
  const key = {};
  const map = new PageWeakMap<object, object>([[key, key]]);
  expect([Object.getPrototypeOf(map) === WeakMap.prototype, map.get(key) === key, map instanceof PageWeakMap]).toEqual([true, true, true]);
});

it('is one that lets go of its keys where Auwla makes it for the whole page, however late', () => {
  pageBegins();
  const isEngines = (map: object) => Object.getPrototypeOf(map) === WeakMap.prototype;
  expect(isEngines(madeForPage(() => new PageWeakMap()))).toBe(false);
  expect(() => madeForPage(() => { throw new Error('in the making'); })).toThrow('in the making');
  expect(isEngines(new PageWeakMap())).toBe(true);

  // The runtime makes the stores of an app so, as `prepareApp` tells it to (`lynx/mount-app.ts`).
  makeStoresWith(madeForPage);
  expect(isEngines(makeStore(() => new PageWeakMap()))).toBe(false);
});
