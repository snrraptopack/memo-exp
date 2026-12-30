import { expect, it } from 'bun:test';
import { createApplicationRuntime, createIndexedValueSlot, runWithApplicationRuntime } from '@auwla/runtime';
import { Transition } from '@auwla/runtime/transition';
import { Window } from 'happy-dom';
import { createMemoryRouteHistory, createRouteRuntime } from '../src';
import type { RouteEnvironment } from '../src/route-environment';

/** A browser's history, as far as the router uses it. `step` is what its back and forward buttons do. */
function browser() {
  const entries: { href: string; state: unknown }[] = [{ href: 'http://localhost/', state: null }];
  let index = 0;
  let popped: EventListener | undefined;
  const entry = (state: unknown, href: string | URL) => ({ href: new URL(href, entries[index]!.href).href, state });
  const environment = {
    location: { get href() { return entries[index]!.href; } },
    history: {
      get state() { return entries[index]!.state; },
      replaceState(state: unknown, _title: string, href: string) { entries[index] = entry(state, href); },
      pushState(state: unknown, _title: string, href: string) { entries.splice(index + 1, entries.length, entry(state, href)); index += 1; },
    },
    addEventListener(type: string, listener: EventListener) { popped = type === 'popstate' ? listener : popped; },
    removeEventListener() {},
  } as unknown as RouteEnvironment;
  return {
    environment,
    step(by: number, hasUAVisualTransition = false) {
      index += by;
      popped?.(Object.assign(new Event('popstate'), { hasUAVisualTransition }));
    },
  };
}

function fixture(options: { readonly types?: Parameters<typeof Transition>[0]['types'] } = {}, environment?: RouteEnvironment) {
  const document = new Window().document as unknown as Document;
  Object.defineProperty(document, 'hidden', { value: false });
  const application = createApplicationRuntime('navigation-transition', { document });
  const inApplication = <T>(work: () => T) => runWithApplicationRuntime(application, work);
  const history = createMemoryRouteHistory({ initialEntries: ['/'] });
  const runtime = createRouteRuntime(environment === undefined ? { routeHistory: history } : { environment });
  const pending: Array<() => void> = [];
  /** What the CSS may ask for, of each transition so far. */
  const types: string[][] = [];
  document.startViewTransition = ((update: () => void) => {
    const own = new Set<string>();
    const done = new Promise<void>((resolve, reject) => {
      pending.push(() => Promise.resolve().then(update).then(() => { types.push([...own]); }).then(resolve, reject));
    });
    return { ready: done, finished: done, updateCallbackDone: done, skipTransition() {}, types: own };
  }) as typeof document.startViewTransition;
  const anchor = document.createTextNode('');
  document.body.appendChild(anchor);
  inApplication(() => {
    const slot = createIndexedValueSlot(anchor, { id: 'fixture', entity: undefined, batch: null });
    slot.write(Transition({ name: 'page', change: location => location.pathname, ...options }));
  });

  /** Navigate, and wait until the page is there. */
  async function go(navigate: () => unknown): Promise<void> {
    inApplication(navigate);
    await Promise.resolve();
    pending.shift()!();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  return { history, runtime, pending, inApplication, types, go };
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

it('tells the CSS which way it goes, by the place in the history', async () => {
  const { environment, step } = browser();
  const { runtime, types, go } = fixture({}, environment);
  const disconnect = runtime.connect();
  await go(() => runtime.navigate('/list'));
  await go(() => runtime.navigate('/list/1'));
  await go(() => runtime.navigate('/list/2', { replace: true }));
  await go(() => step(-1));
  expect(runtime.route.pathname).toBe('/list');
  await go(() => step(1));
  expect(runtime.route.pathname).toBe('/list/2');
  await go(() => step(-2));
  expect(types).toEqual([['forward'], ['forward'], ['replace'], ['back'], ['forward'], ['back']]);
  disconnect();
});

it('knows its place in the history on a page that was loaded again', async () => {
  const addresses = ['/', '/list', '/list/1'];
  let navigated!: (event: Event) => void;
  // The second of three pages, in a browser with the Navigation API.
  const { runtime, types, go } = fixture({}, {
    location: { href: 'http://localhost/list' },
    navigation: {
      currentEntry: { key: 'entry-1', index: 1 },
      addEventListener(_type: string, listener: (event: Event) => void) { navigated = listener; },
      removeEventListener() {},
    },
  } as unknown as RouteEnvironment);
  const step = (index: number) => navigated(Object.assign(new Event('navigate'), {
    canIntercept: true,
    navigationType: 'traverse',
    destination: { url: `http://localhost${addresses[index]}`, key: `entry-${index}`, index, getState: () => null },
    intercept: ({ handler }: { handler(): Promise<void> }) => { void handler(); },
  }));
  const disconnect = runtime.connect();
  await go(() => step(0));
  expect(runtime.route.pathname).toBe('/');
  await go(() => step(2));
  expect(runtime.route.pathname).toBe('/list/1');
  expect(types).toEqual([['back'], ['forward']]);
  disconnect();
});

it('plays nothing over a step that the browser has shown itself, as for a swipe', async () => {
  const { environment, step } = browser();
  const { runtime, pending, types, go, inApplication } = fixture({}, environment);
  const disconnect = runtime.connect();
  await go(() => runtime.navigate('/list'));
  inApplication(() => step(-1, true));
  expect(runtime.route.pathname).toBe('/');
  expect(pending).toEqual([]);
  // It is still known where that was.
  await go(() => step(1));
  expect(types).toEqual([['forward'], ['forward']]);
  disconnect();
});

it('reads a link to the page before this one as going back', async () => {
  const { runtime, types, go } = fixture();
  await go(() => runtime.navigate('/list'));
  await go(() => runtime.navigate('/'));
  await go(() => runtime.navigate('/other'));
  expect(types).toEqual([['forward'], ['back'], ['forward']]);
});

it('takes what the app says in place of the way', async () => {
  const { runtime, types, go } = fixture({ types: (from, to) => (to.pathname === '/plain' ? undefined : [from.pathname.slice(1), 'left']) });
  await go(() => runtime.navigate('/a'));
  await go(() => runtime.navigate('/b'));
  await go(() => runtime.navigate('/plain'));
  expect(types).toEqual([['', 'left'], ['a', 'left'], ['forward']]);
});
