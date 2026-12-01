import { expect, it } from 'bun:test';
import { createApplicationRuntime, createIndexedValueSlot, runWithApplicationRuntime } from '@auwla/runtime';
import { Transition } from '@auwla/runtime/transition';
import { Window } from 'happy-dom';
import { createMemoryRouteHistory, createRouteRuntime } from '../src';

function fixture() {
  const document = new Window().document as unknown as Document;
  Object.defineProperty(document, 'hidden', { value: false });
  const application = createApplicationRuntime('navigation-transition', { document });
  const inApplication = <T>(work: () => T) => runWithApplicationRuntime(application, work);
  const history = createMemoryRouteHistory({ initialEntries: ['/'] });
  const runtime = createRouteRuntime({ routeHistory: history });
  const pending: Array<() => void> = [];
  document.startViewTransition = ((update: () => void) => {
    const done = new Promise<void>((resolve, reject) => {
      pending.push(() => Promise.resolve().then(update).then(resolve, reject));
    });
    return { ready: done, finished: done, updateCallbackDone: done, skipTransition() {} };
  }) as typeof document.startViewTransition;
  const anchor = document.createTextNode('');
  document.body.appendChild(anchor);
  inApplication(() => {
    const slot = createIndexedValueSlot(anchor, { id: 'fixture', entity: undefined, batch: null });
    slot.write(Transition({ name: 'page', change: location => location.pathname }));
  });
  return { history, runtime, pending, inApplication };
}

it('publishes the route in the transition callback and skips hash-only changes', async () => {
  const { history, runtime, pending, inApplication } = fixture();
  const result = inApplication(() => runtime.navigate('/guide'));
  expect(result.status).toBe('preparing');
  expect(runtime.route.pathname).toBe('/');
  expect(new URL(history.location.href).pathname).toBe('/');

  pending.shift()!();
  if (result.status === 'preparing') {
    await expect(result.finished).resolves.toMatchObject({ status: 'completed' });
  }
  expect(runtime.route.pathname).toBe('/guide');
  expect(inApplication(() => runtime.navigate('/guide', { hash: 'install' })).status).toBe('completed');
  expect(runtime.route.hash).toBe('#install');
  expect(pending).toEqual([]);
});

it('a superseded transition cannot publish an older destination', async () => {
  const { runtime, pending, inApplication } = fixture();
  const first = inApplication(() => runtime.navigate('/first'));
  const second = inApplication(() => runtime.navigate('/second'));

  pending.shift()!();
  if (first.status === 'preparing') {
    await expect(first.finished).rejects.toMatchObject({ name: 'AbortError' });
  }
  expect(runtime.route.pathname).toBe('/');

  pending.shift()!();
  if (second.status === 'preparing') {
    await expect(second.finished).resolves.toMatchObject({ status: 'completed' });
  }
  expect(runtime.route.pathname).toBe('/second');
});
