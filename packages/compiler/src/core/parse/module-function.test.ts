import { expect, it } from 'bun:test';
import { toModuleFunction } from './module-function';

it('keeps callback arguments local when executing a compiled module in strict mode', () => {
  const module = toModuleFunction(`
    export function callback(x = arguments.length) {
      const read = () => [...arguments];
      return [x, read()];
    }
  `);
  expect(module.globals).toEqual([]);
  expect(module.bareGlobals).toEqual([]);
  const exports = {} as { callback(...args: unknown[]): unknown };
  new Function('_imports', '_exports', '_exportStar', ...module.globals, module.body)([], exports);
  expect(exports.callback(undefined, 4)).toEqual([2, [undefined, 4]]);
});

it('keeps a module-level arrow read of arguments unresolved', () => {
  expect(toModuleFunction('export const read = () => arguments;').globals).toContain('arguments');
});
