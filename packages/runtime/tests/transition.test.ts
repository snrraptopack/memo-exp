import { expect, it, vi } from 'bun:test';
import { readFileSync } from 'node:fs';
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

it('follows the routes only with a region that says when the page changes', () => {
  const document = new Window().document as unknown as Document;
  Object.assign(document, { startViewTransition: () => ({}) });
  const runtime = createApplicationRuntime('transition-routes', { document });
  const put = () => {
    const anchor = document.createTextNode('');
    document.body.appendChild(anchor);
    return createValueSlot(anchor, { id: 'fixture', entity: undefined, batch: null });
  };

  runWithApplicationRuntime(runtime, () => {
    const grid = put();
    grid.write(Transition({ name: 'grid', children: 'Cards' }));
    expect(readRouteTransition()).toBeUndefined();
    const page = put();
    page.write(Transition({ name: 'page', change: (loc) => loc.pathname, children: 'Home' }));
    expect(readRouteTransition()).toBeDefined();
    page.dispose();
    expect(readRouteTransition()).toBeUndefined();
    grid.dispose();
  });
});

it('gives a region its look, and says how far the old page was scrolled, until it is over', async () => {
  const window = new Window();
  const document = window.document as unknown as Document;
  Object.defineProperty(document, 'hidden', { value: false });
  const runtime = createApplicationRuntime('transition-look', { document });
  const root = document.documentElement;
  const seen: string[] = [];
  let top = -300;
  let end!: () => void;
  document.startViewTransition = ((update: () => void) => {
    const updated = Promise.resolve().then(() => {
      update();
      const { style } = document.querySelector<HTMLElement>('.pages')!;
      seen.push(style.getPropertyValue('view-transition-name'), style.getPropertyValue('view-transition-class'), root.style.getPropertyValue('--aw-shift'));
    });
    return { ready: updated, finished: new Promise<void>(resolve => { end = resolve; }), updateCallbackDone: updated, skipTransition: vi.fn() };
  }) as typeof document.startViewTransition;

  const anchor = document.createTextNode('');
  document.body.appendChild(anchor);
  const transition = runWithApplicationRuntime(runtime, () => {
    const slot = createValueSlot(anchor, { id: 'fixture', entity: undefined, batch: null });
    slot.write(Transition({ name: 'page', class: 'pages', look: 'push', children: 'Home' }));
    return createTransition();
  });
  const region = document.querySelector<HTMLElement>('.pages')!;
  region.getBoundingClientRect = () => ({ top }) as DOMRect;
  region.style.setProperty('view-transition-class', 'own');

  await transition.run(() => { top = 0; });
  expect(seen).toEqual(['page', 'push', '-300px']);
  await Promise.resolve();
  expect(region.style.getPropertyValue('view-transition-name')).toBe('');
  expect(region.style.getPropertyValue('view-transition-class')).toBe('own');
  expect(root.style.getPropertyValue('--aw-shift')).toBe('-300px');
  end();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(root.style.getPropertyValue('--aw-shift')).toBe('');
});

/**
 * The browser draws a transition above the whole page, so a column's `overflow: hidden` does not hold the pages in it: they
 * passed over the rest of a wide window (2026-12-30). No engine here draws one, so this reads the rules.
 */
it('cuts off each look that moves sideways at the sides of its region', () => {
  const css = readFileSync(new URL('../transitions.css', import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '');
  const sideways = [...css.matchAll(/@keyframes ([\w-]+) \{((?:[^{}]*\{[^{}]*\})*)/g)]
    .filter(([, , steps]) => steps!.includes('translateX')).map(([, name]) => name!);
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({ selectors: selectors!, body: body! }));
  const looks = new Set<string>();
  for (const { selectors, body } of rules) {
    if (!sideways.some((name) => new RegExp(`${name}\\b`).test(body))) continue;
    for (const [, look] of selectors.matchAll(/\(\.(\w+)\)/g)) looks.add(look!);
  }
  expect([...looks].sort()).toEqual(['push', 'slide']);
  for (const look of looks) {
    const cut = rules.some(({ selectors, body }) => selectors.includes(`::view-transition-group(.${look})`) && /overflow-x: clip/.test(body));
    expect(cut).toBe(true);
  }
});

/**
 * One page out and then the other in shows what is behind both: the website's yellow title band flashed white at each
 * page (2027-01-01). With the same times for both, added up, what the pages have in common never changes.
 */
it('keeps what both pages have as it is in a fade', () => {
  const css = readFileSync(new URL('../transitions.css', import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '');
  const said = (side: 'old' | 'new', property: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors]) => selectors!.includes(`::view-transition-${side}(.fade)`))
    .map(([, , body]) => new RegExp(`${property}: ([^;]+);`).exec(body!)?.[1])
    .findLast((value) => value !== undefined);
  for (const side of ['old', 'new'] as const) {
    expect(said(side, 'mix-blend-mode')).toBe('plus-lighter');
  }
  expect(said('old', 'animation')).toMatch(/^aw-fade-out /);
  expect(said('new', 'animation')).toBe(said('old', 'animation')!.replace('aw-fade-out', 'aw-fade-in'));
});
