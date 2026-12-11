/**
 * `auwla()`'s options as a config file gives them. Vite loads `vite.config.ts` without type-checking
 * it, so `auwla()` with no options reaches the plugin and must answer with AW-P002, not a `TypeError`.
 */
import { describe, expect, it } from 'bun:test';
import auwla from '../src';

describe('auwla() options', () => {
  it('answers a missing clientEntry with AW-P002', () => {
    expect(() => (auwla as (options?: unknown) => unknown)()).toThrow('auwla: `auwla()` has no `clientEntry` option (vite.config.ts)');
  });

  it('answers an empty clientEntry with AW-P002', () => {
    expect(() => auwla({ clientEntry: '' })).toThrow('auwla: The `clientEntry` option of `auwla()` is empty (vite.config.ts)');
  });
});
