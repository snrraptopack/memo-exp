import { expect, it, vi } from 'bun:test';
import { Window } from 'happy-dom';
import { createApplicationRuntime, runWithApplicationRuntime } from '../src/kernel';
import { createValueSlot } from '../src/render-value';
import { installRouteTransition, readRouteTransition } from '../src/route-transition';
import { createTransition, Transition } from '../src/transition';

it('captures a local region on entry and exit and restores its temporary name', async () => {
  const document = new Window().document as unknown as Document;
  Object.defineProperty(document, 'hidden', { value: false });
  const runtime = createApplicationRuntime('transition-test', { document });
  const captures: string[][] = [];
  function names() {
    return Array.from(document.querySelectorAll<HTMLElement>('[style*="view-transition-name"]'), element =>
      element.style.getPropertyValue('view-transition-name'));
  }

  document.startViewTransition = ((update: () => void) => {
    const updated = Promise.resolve().then(() => {
      captures.push(names());
      update();
      captures.push(names());
    });
    return { ready: updated, finished: updated, updateCallbackDone: updated, skipTransition: vi.fn() };
  }) as typeof document.startViewTransition;

  const anchor = document.createTextNode('');
  document.body.appendChild(anchor);
  const { slot, transition } = runWithApplicationRuntime(runtime, () => ({
    slot: createValueSlot(anchor, { id: 'fixture', entity: undefined, batch: null }),
    transition: createTransition({ names: ['notice'] }),
  }));

  await transition.run(() => {
    slot.write(Transition({ name: 'notice', children: 'Saved' }));
  });
  expect(document.body.textContent).toBe('Saved');
  expect(names()).toEqual([]);

  await transition.run(() => {
    slot.write(null);
  });
  expect(document.body.textContent).toBe('');
  expect(captures).toEqual([[], ['notice'], ['notice'], []]);
});

it('keeps a host route transition intact when document.startViewTransition is unavailable', () => {
  const document = new Window().document as unknown as Document;
  const runtime = createApplicationRuntime('transition-native-host', { document });
  const hostTransition = vi.fn(() => undefined);
  const anchor = document.createTextNode('');
  document.body.appendChild(anchor);

  runWithApplicationRuntime(runtime, () => {
    installRouteTransition(hostTransition);
    const slot = createValueSlot(anchor, { id: 'fixture', entity: undefined, batch: null });
    slot.write(Transition({ name: 'page', change: (loc) => loc.pathname, children: 'Home' }));
    expect(readRouteTransition()).toBe(hostTransition);
    slot.dispose();
    expect(readRouteTransition()).toBe(hostTransition);
  });
});
