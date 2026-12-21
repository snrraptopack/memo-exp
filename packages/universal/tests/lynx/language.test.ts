/**
 * The main thread's built-ins (`lynx/web-platform/language.ts`, `dom-exception.ts`,
 * `base64-text.ts`), each run here beside Bun's own and expected to answer the same, including
 * for the edge cases the spec spells out: negative and fractional indexes, holes, out-of-range
 * indexes, empty searches, `$` patterns, lone surrogates.
 */
import { describe, expect, it } from 'bun:test';
import { atob, btoa } from '../../lynx/web-platform/base64-text';
import { DOMException } from '../../lynx/web-platform/dom-exception';
import { builtIns } from '../../lynx/web-platform/language';

/** Run `ours` and `native` the same way; both must return equal results, or both throw the same kind. */
function same(ours: () => unknown, native: () => unknown): void {
  let ourResult: unknown;
  let nativeResult: unknown;
  let ourError: unknown = null;
  let nativeError: unknown = null;
  try {
    ourResult = ours();
  } catch (error) {
    ourError = error;
  }
  try {
    nativeResult = native();
  } catch (error) {
    nativeError = error;
  }
  if (nativeError !== null) {
    expect(ourError).toBeInstanceOf((nativeError as Error).constructor);
  } else {
    expect(ourError).toBeNull();
    expect(comparable(ourResult)).toEqual(comparable(nativeResult));
  }
}

/**
 * A typed array as its kind and a plain array of its items: Bun's `toEqual` finds two typed arrays
 * holding NaN unequal, where two plain arrays holding NaN are equal.
 */
function comparable(value: unknown): unknown {
  return ArrayBuffer.isView(value) && !(value instanceof DataView)
    ? [value.constructor.name, ...Array.from(value as Uint8Array)]
    : value;
}

// eslint-disable-next-line no-sparse-arrays
const SAMPLE = [3, 1, , 'b', undefined, 10, 2] as unknown[];
const INDEXES = [0, 1, -1, -7, -8, 6, 7, 1.7, -1.2, NaN, Infinity, -Infinity, '2', undefined];

describe('arrays', () => {
  it('at', () => {
    for (const index of INDEXES) same(() => builtIns.at.call(SAMPLE, index), () => SAMPLE.at(index as number));
    same(() => builtIns.at.call({ length: 2, 1: 'x' }, -1), () => Array.prototype.at.call({ length: 2, 1: 'x' }, -1));
    same(() => builtIns.at.call(null as never, 0), () => Array.prototype.at.call(null, 0));
  });

  it('findLast and findLastIndex', () => {
    const isNumber = (value: unknown) => typeof value === 'number';
    same(() => builtIns.findLast.call(SAMPLE, isNumber), () => SAMPLE.findLast(isNumber));
    same(() => builtIns.findLastIndex.call(SAMPLE, isNumber), () => SAMPLE.findLastIndex(isNumber));
    same(() => builtIns.findLastIndex.call(SAMPLE, () => false), () => SAMPLE.findLastIndex(() => false));
    same(() => builtIns.findLast.call(SAMPLE, 'nope' as never), () => SAMPLE.findLast('nope' as never));
  });

  it('toReversed, toSorted, toSpliced and with', () => {
    same(() => builtIns.arrayToReversed.call(SAMPLE), () => SAMPLE.toReversed());
    same(() => builtIns.arrayToSorted.call(SAMPLE), () => SAMPLE.toSorted());
    same(() => builtIns.arrayToSorted.call([3, 20, 100], (a, b) => (a as number) - (b as number)), () => [3, 20, 100].toSorted((a, b) => a - b));
    same(() => builtIns.arrayToSorted.call([1], 'nope' as never), () => [1].toSorted('nope' as never));
    for (const args of [[], [1], [1, 2], [-2, 1, 'x', 'y'], [10, 0, 'z'], [-100], [2, Infinity], [1, -5, 'q']] as unknown[][]) {
      same(() => (builtIns.arrayToSpliced as (...a: unknown[]) => unknown).apply(SAMPLE, args), () => (SAMPLE.toSpliced as (...a: unknown[]) => unknown)(...args));
    }
    for (const index of [0, -1, 6, 7, -8, 2.5]) {
      same(() => builtIns.arrayWith.call(SAMPLE, index, 'new'), () => SAMPLE.with(index, 'new'));
    }
    // The originals are untouched.
    expect(SAMPLE.length).toBe(7);
    expect(SAMPLE[0]).toBe(3);
  });
});

describe('typed arrays', () => {
  const kinds = [new Uint8Array([5, 1, 200, 3]), new Float64Array([1.5, -0, NaN, -3]), new BigInt64Array([5n, -2n, 9n])] as const;

  it('at, findLast and findLastIndex', () => {
    for (const array of kinds) {
      for (const index of INDEXES) same(() => builtIns.typedAt.call(array as never, index), () => array.at(index as number));
      const big = (value: unknown) => Number(value) > 2;
      same(() => builtIns.typedFindLast.call(array as never, big), () => (array as Uint8Array).findLast(big));
      same(() => builtIns.typedFindLastIndex.call(array as never, big), () => (array as Uint8Array).findLastIndex(big));
    }
  });

  it('toReversed, toSorted and with, as the same kind of array', () => {
    for (const array of kinds) {
      same(() => builtIns.typedToReversed.call(array as never), () => array.toReversed());
      same(() => builtIns.typedToSorted.call(array as never), () => array.toSorted());
      expect(builtIns.typedToSorted.call(array as never)).toBeInstanceOf(array.constructor as never);
    }
    same(() => builtIns.typedWith.call(kinds[0] as never, 1, 300), () => kinds[0].with(1, 300));
    same(() => builtIns.typedWith.call(kinds[0] as never, 9, 1), () => kinds[0].with(9, 1));
    same(() => builtIns.typedWith.call(kinds[2] as never, -1, 7n), () => kinds[2].with(-1, 7n));
    same(() => builtIns.typedAt.call([1, 2] as never, 0), () => (Uint8Array.prototype.at as (i: number) => unknown).call([1, 2], 0));
  });

  it('makes the built-in kind for a subclass, as the spec does', () => {
    class Bytes extends Uint8Array {}
    const copy = builtIns.typedToReversed.call(new Bytes([1, 2]) as never);
    expect(Object.getPrototypeOf(copy)).toBe(Uint8Array.prototype);
  });
});

describe('strings', () => {
  it('at', () => {
    for (const index of INDEXES) same(() => builtIns.stringAt.call('héllo', index), () => 'héllo'.at(index as number));
  });

  it('replaceAll with a string search, its $ patterns, and a function', () => {
    const cases: [string, unknown, unknown][] = [
      ['a-b-c', '-', '+'],
      ['aaa', 'a', 'b'],
      ['abc', '', '_'],
      ['', '', 'x'],
      ['x.y.z', '.', '$$|$&|$`|$\'|$1|$'],
      ['banana', 'an', (match: string, position: number) => `[${match}@${position}]`],
      ['null undefined', null, 'N'],
      ['aaaa', 'aa', 'b'],
    ];
    for (const [text, search, replacement] of cases) {
      same(() => builtIns.replaceAll.call(text, search, replacement), () => text.replaceAll(search as string, replacement as string));
    }
  });

  it('replaceAll with a regular expression: global only', () => {
    same(() => builtIns.replaceAll.call('a1b2', /\d/g, '#'), () => 'a1b2'.replaceAll(/\d/g, '#'));
    same(() => builtIns.replaceAll.call('a1b2', /(\d)/g, '<$1>'), () => 'a1b2'.replaceAll(/(\d)/g, '<$1>'));
    same(() => builtIns.replaceAll.call('a1b2', /\d/, '#'), () => 'a1b2'.replaceAll(/\d/, '#'));
  });

  it('isWellFormed and toWellFormed', () => {
    for (const text of ['plain', 'pair \ud83d\ude00', 'lone high \ud83d end', 'lone low \ude00', '\ude00\ud83d', '']) {
      same(() => builtIns.isWellFormed.call(text), () => text.isWellFormed());
      same(() => builtIns.toWellFormed.call(text), () => text.toWellFormed());
    }
  });
});

describe('objects, maps and promises', () => {
  it('Object.hasOwn', () => {
    same(() => builtIns.hasOwn({ a: 1 }, 'a'), () => Object.hasOwn({ a: 1 }, 'a'));
    same(() => builtIns.hasOwn({ a: 1 }, 'toString'), () => Object.hasOwn({ a: 1 }, 'toString'));
    same(() => builtIns.hasOwn('text', 'length'), () => Object.hasOwn('text' as unknown as object, 'length'));
    same(() => builtIns.hasOwn(null, 'a'), () => Object.hasOwn(null as never, 'a'));
  });

  it('Object.groupBy and Map.groupBy', () => {
    const items = [1, 2, 3, 4, 5, -0, 0];
    const parity = (value: number) => (value % 2 === 0 ? 'even' : 'odd');
    same(() => ({ ...builtIns.objectGroupBy(items, parity) }), () => ({ ...Object.groupBy(items, parity) }));
    expect(Object.getPrototypeOf(builtIns.objectGroupBy(items, parity))).toBeNull();
    same(() => [...builtIns.mapGroupBy(items, (value) => value)], () => [...Map.groupBy(items, (value) => value)]);
    same(() => builtIns.objectGroupBy(items, 'nope' as never), () => Object.groupBy(items, 'nope' as never));
  });

  it('Promise.withResolvers', async () => {
    const { promise, resolve } = builtIns.withResolvers.call(Promise) as PromiseWithResolvers<number>;
    resolve(7);
    expect(await promise).toBe(7);
    const rejected = builtIns.withResolvers.call(Promise) as PromiseWithResolvers<number>;
    rejected.reject(new Error('no'));
    await expect(rejected.promise).rejects.toThrow('no');
  });
});

describe("errors' cause", () => {
  it('wraps the error constructors so they take a cause, and keeps instanceof both ways', () => {
    // A stand-in engine: an Error that ignores its options, as Lynx's main thread does.
    const scope = globalThis as unknown as Record<string, unknown>;
    // Every constructor the install wraps is put back afterwards, with its prototype's constructor.
    const names = ['Error', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError', 'AggregateError'];
    const saved = Object.fromEntries(names.map((name) => [name, scope[name]]));
    const savedConstructors = Object.fromEntries(names.map((name) => [name, (saved[name] as { prototype: object }).prototype.constructor]));
    const savedParents = Object.fromEntries(names.map((name) => [name, Object.getPrototypeOf(saved[name] as object)]));

    // Pretend `cause` is ignored: the stand-in passes on only the message.
    const Ignoring = function (this: unknown, message?: string) {
      const error = Reflect.construct(saved.Error as ErrorConstructor, [message], new.target ?? Ignoring) as Error;
      return error;
    } as unknown as ErrorConstructor;
    Object.defineProperty(Ignoring, 'prototype', { value: (saved.Error as ErrorConstructor).prototype });

    try {
      scope.Error = Ignoring;
      expect('cause' in new (scope.Error as ErrorConstructor)('x', { cause: 1 })).toBe(false);

      builtIns.installErrorCause();
      const Wrapped = scope.Error as ErrorConstructor;
      const error = new Wrapped('failed', { cause: 'the network' });
      expect(error.cause).toBe('the network');
      expect(Object.getOwnPropertyDescriptor(error, 'cause')?.enumerable).toBe(false);
      expect(error).toBeInstanceOf(Wrapped);
      expect(new RangeError('engine-made')).toBeInstanceOf(Wrapped);

      class RequestError extends Wrapped {
        constructor(message: string, cause: unknown) {
          super(message, { cause });
        }
      }
      const request = new RequestError('bad', 404);
      expect(request.cause).toBe(404);
      expect(request).toBeInstanceOf(RequestError);
      expect(request.message).toBe('bad');
      expect((scope.TypeError as ErrorConstructor)('called', { cause: 2 }).cause).toBe(2);
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        Object.setPrototypeOf(value as object, savedParents[name] as object);
        Object.defineProperty(scope, name, { value, writable: true, configurable: true, enumerable: false });
        Object.defineProperty((value as { prototype: object }).prototype, 'constructor', {
          value: savedConstructors[name],
          writable: true,
          configurable: true,
          enumerable: false,
        });
      }
    }
  });
});

describe('DOMException, atob and btoa', () => {
  it('names the error, with its legacy code, as an Error', () => {
    const ours = new DOMException('stopped', 'AbortError');
    const native = new globalThis.DOMException('stopped', 'AbortError');
    expect([ours.name, ours.message, ours.code]).toEqual([native.name, native.message, native.code]);
    expect(ours).toBeInstanceOf(Error);
    expect(new DOMException().name).toBe('Error');
    expect(new DOMException('x', 'MadeUp').code).toBe(0);
    expect((DOMException as unknown as Record<string, number>).ABORT_ERR).toBe(20);
  });

  it('encodes and decodes as the browser does', () => {
    for (const text of ['', 'a', 'ab', 'abc', 'hello\u00ff\u0000']) {
      same(() => btoa(text), () => globalThis.btoa(text));
    }
    for (const encoded of ['', 'YQ==', 'YQ', 'YWI', ' Y W J j\n', 'YWJj', '=', 'Y', 'YQ=', '@@@@', 'YQ==YQ==']) {
      same(() => atob(encoded), () => globalThis.atob(encoded));
    }
    expect(() => btoa('€')).toThrow('Latin-1');
  });
});
