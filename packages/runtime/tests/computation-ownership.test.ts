/** Empty collectors need no disposal registration; actual subscriptions do. */
import { expect, it } from 'bun:test';
import {
  captureComputationScope, createComputation, createSiteComputation, noteOwnOutput,
  publishVersions, resetComputationScope, trackRead,
} from '../src/computation';
import { createWriteBatch } from '../src/write-batch';
import {
  createApplicationRuntime,
  getActiveApplicationRuntime,
  getExtensionStore,
  registerEntity,
  runWithApplicationRuntime,
  unregisterSubtree,
} from '../src/kernel';

function currentFrame() {
  const collector = getActiveApplicationRuntime().state.computation as { current: object | null } | undefined;
  if (collector === undefined) throw new Error('missing collector');
  return collector.current;
}

it('lends only finished empty frames and restores the enclosing collector', () => {
  const runtime = createApplicationRuntime();
  runWithApplicationRuntime(runtime, () => {
    const entity = { id: 'row', parent: null, render() {} };
    const batch = createWriteBatch(entity);
    const site = () => createSiteComputation(batch, entity);
    const outer = site();
    const inner = site();
    outer.begin();
    const enclosing = currentFrame();
    inner.begin();
    const nested = currentFrame();
    expect(nested).not.toBe(enclosing);
    inner.end();
    expect(currentFrame()).toBe(enclosing);
    inner.begin();
    expect(currentFrame()).toBe(nested);
    const restore = captureComputationScope();
    inner.end();
    const writer = site();
    writer.begin();
    expect(currentFrame()).not.toBe(nested);
    const written = currentFrame();
    noteOwnOutput({});
    writer.end();
    const sibling = site();
    sibling.begin();
    expect(currentFrame()).not.toBe(written);
    sibling.end();
    outer.end();
    expect(currentFrame()).toBeNull();
    restore();
    expect(currentFrame()).toBe(nested);
    resetComputationScope();
  });
  runtime.dispose();
});

it('keeps a late subscription in the creating application after an abandoned read', () => {
  const first = createApplicationRuntime();
  const second = createApplicationRuntime();
  const key = {};
  let notifications = 0;
  const site = runWithApplicationRuntime(first, () => {
    const entity = { id: 'row', parent: null, render() {} };
    registerEntity(entity);
    const batch = createWriteBatch(entity);
    batch.mark = () => notifications++;
    const site = createSiteComputation(batch, entity);
    site.begin();
    site.end();
    expect(site.changed()).toBe(false);
    site.begin();
    const abandoned = currentFrame();
    resetComputationScope();
    const sibling = createSiteComputation(batch, entity);
    sibling.begin();
    expect(currentFrame()).not.toBe(abandoned);
    sibling.end();
    return site;
  });
  runWithApplicationRuntime(second, () => {
    registerEntity({ id: 'row', parent: null, render() {} });
    site.begin();
    trackRead(() => notifications, 0, key);
    site.end();
    unregisterSubtree('row');
    publishVersions([key]);
    expect(site.changed()).toBe(true);
    expect(notifications).toBe(1);
  });
  runWithApplicationRuntime(first, () => {
    unregisterSubtree('row');
    publishVersions([key]);
    expect(notifications).toBe(1);
  });
  first.dispose();
  second.dispose();
});

it('registers only after a computation starts subscribing, then disposes it with its entity', () => {
  const runtime = createApplicationRuntime();
  runWithApplicationRuntime(runtime, () => {
    const entity = { id: 'row', parent: null, render() {} };
    registerEntity(entity);
    let notifications = 0;
    const computation = createComputation(() => notifications++, entity);
    const owners = getExtensionStore<Map<string, Set<unknown>>>('aw:owned-computations', () => new Map());
    expect(owners.size).toBe(0);

    computation.begin();
    computation.end();
    expect(owners.size).toBe(0);

    // A later run can discover a hidden read even when the initial run had none.
    const key = {};
    let version = 0;
    computation.begin();
    trackRead(() => version, 'value', key);
    computation.end();
    expect(owners.get(entity.id)?.size).toBe(1);
    version++;
    publishVersions([key]);
    expect(notifications).toBe(1);

    unregisterSubtree(entity.id);
    expect(owners.size).toBe(0);
    version++;
    publishVersions([key]);
    expect(notifications).toBe(1);
  });
  runtime.dispose();
});

it('keeps subscription ownership independent across applications with the same entity id', () => {
  const first = createApplicationRuntime();
  const second = createApplicationRuntime();
  const key = {};
  let version = 0;
  const notified: string[] = [];
  for (const [runtime, name] of [[first, 'first'], [second, 'second']] as const) {
    runWithApplicationRuntime(runtime, () => {
      const entity = { id: 'row', parent: null, render() {} };
      registerEntity(entity);
      const computation = createComputation(() => notified.push(name), entity);
      computation.begin();
      trackRead(() => version, 'value', key);
      computation.end();
    });
  }
  runWithApplicationRuntime(second, () => unregisterSubtree('row'));
  runWithApplicationRuntime(first, () => {
    version++;
    publishVersions([key]);
  });
  expect(notified).toEqual(['first']);
  first.dispose();
  second.dispose();
});
