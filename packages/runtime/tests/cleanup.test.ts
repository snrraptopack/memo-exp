import { expect, it } from 'bun:test';
import { cleanup, cleanupSites, disposeOwnerCleanups, ownCleanup } from '../src/cleanup';
import '../src/computation';
import '../src/mutation';
import {
  createApplicationRuntime, registerEntity, runWithApplicationRuntime, unregisterSubtree,
} from '../src/kernel';

function registerRow() {
  registerEntity({ id: 'row', parent: null, render() {} });
}

it('does not initialize unused features when unregistering a plain entity', () => {
  // Disposal hooks are shared across applications, their data is not.
  const first = createApplicationRuntime();
  runWithApplicationRuntime(first, () => {
    registerRow();
    cleanupSites('row', () => {});
  });
  first.dispose();

  const other = createApplicationRuntime();
  runWithApplicationRuntime(other, () => {
    registerRow();
    const before = [...other.state.extensions.keys()];
    unregisterSubtree('row');
    expect([...other.state.extensions.keys()]).toEqual(before);
  });
  other.dispose();
});

it('promotes a site disposer in registration order and releases an early resource only once', () => {
  const runtime = createApplicationRuntime();
  runWithApplicationRuntime(runtime, () => {
    registerRow();
    const calls: string[] = [];
    cleanupSites('row', () => calls.push('sites'));
    const release = ownCleanup('row', () => calls.push('early'));
    cleanup('row', function (this: unknown) {
      expect(Array.isArray(this)).toBe(true);
      calls.push('authored');
    });
    cleanupSites('row', () => calls.push('later'));
    release();
    unregisterSubtree('row');
    release();
    expect(calls).toEqual(['early', 'later', 'authored', 'sites']);
  });
  runtime.dispose();
});

it('continues draining after a site error and reports errors in reverse registration order', () => {
  const runtime = createApplicationRuntime();
  runWithApplicationRuntime(runtime, () => {
    registerRow();
    const first = Error('user');
    const second = Error('sites');
    cleanup('row', () => { throw first; });
    cleanupSites('row', () => { throw second; });
    expect(disposeOwnerCleanups('row')).toEqual([second, first]);
    expect(disposeOwnerCleanups('row')).toBeUndefined();
  });
  runtime.dispose();
});

it('guards a draining owner through nested teardown and permits reuse after failure', () => {
  const runtime = createApplicationRuntime();
  runWithApplicationRuntime(runtime, () => {
    registerRow();
    registerEntity({ id: 'other', parent: null, render() {} });
    const failure = Error('failed cleanup');
    const calls: string[] = [];
    cleanupSites('other', () => {
      expect(disposeOwnerCleanups('row')).toBeUndefined();
      expect(() => cleanup('row', () => {})).toThrow('cannot register cleanup');
      expect(() => cleanupSites('row', () => {})).toThrow('cannot register cleanup');
      calls.push('other');
    });
    cleanupSites('row', () => {
      calls.push('row');
      unregisterSubtree('other');
      throw failure;
    });
    expect(() => unregisterSubtree('row')).toThrow(failure);
    registerRow();
    cleanupSites('row', () => calls.push('new'));
    unregisterSubtree('row');
    expect(calls).toEqual(['row', 'other', 'new']);
  });
  runtime.dispose();
});

it('keeps same-id cleanup independent across applications during disposal', () => {
  const first = createApplicationRuntime();
  const second = createApplicationRuntime();
  const calls: string[] = [];
  runWithApplicationRuntime(first, () => {
    registerRow();
    cleanupSites('row', () => {
      runWithApplicationRuntime(second, () => {
        registerRow();
        cleanupSites('row', () => calls.push('second'));
      });
      calls.push('first');
    });
    unregisterSubtree('row');
  });
  expect(calls).toEqual(['first']);
  second.dispose();
  first.dispose();
  expect(calls).toEqual(['first', 'second']);
});
