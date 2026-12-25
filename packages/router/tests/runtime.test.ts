import { waitFor } from '../../../test-support/helpers';
import { beforeEach, describe, expect, it, spyOn, vi } from 'bun:test';
import {
  createRouteRuntime,
  createMemoryRouteHistory,
  redirectRoute,
  registerRoutedPreparation,
  restoreRoutedPreparationState,
  serializeRoutedPreparationState,
  prepareInitialRoute,
  prepareInitialRoutedRuntime,
  readRoutedPreparation,
} from '../src/internal';
import { setActiveRouteRuntime } from '../src/active-runtime';
import {
  supportsNavigationAPI,
  type NavigationController,
  type NavigationEventLike,
  type RouteEnvironment,
} from '../src/route-environment';

function browserEnvironment(): RouteEnvironment {
  return {
    location: window.location,
    history: window.history,
    addEventListener: (type, listener) =>
      window.addEventListener(type, listener),
    removeEventListener: (type, listener) =>
      window.removeEventListener(type, listener),
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('route runtime', () => {
  it('prepares direct client entry and reuses SSR data only on initial entry', async () => {
    const prepare = vi.fn(() => ({ title: 'Prepared' }));
    registerRoutedPreparation({ id: 'initial-client-data', server: false, prepare });
    const options = {
      environment: {},
      routeHistory: createMemoryRouteHistory({ initialEntries: ['/detail'] }),
      routes: [{ id: 'initial-detail', pattern: '/detail', metadata: { preparations: ['initial-client-data'] } }],
    };
    const runtime = createRouteRuntime(options);
    const previous = setActiveRouteRuntime(runtime);
    let script: HTMLScriptElement | undefined;
    try {
      await prepareInitialRoute();
      expect(readRoutedPreparation('initial-client-data')).toEqual({ title: 'Prepared' });
      expect(prepare).toHaveBeenCalledTimes(1);
      const payload = serializeRoutedPreparationState(runtime);
      script = document.createElement('script');
      script.type = 'application/aw+json';
      script.setAttribute('data-aw-root', 'App');
      script.textContent = JSON.stringify({ version: 1, routed: payload });
      document.body.append(script);
      const adopted = createRouteRuntime({ ...options, routeHistory: createMemoryRouteHistory({ initialEntries: ['/detail'] }) });
      setActiveRouteRuntime(adopted);
      try {
        await prepareInitialRoute();
        expect(readRoutedPreparation('initial-client-data')).toEqual({ title: 'Prepared' });
        expect(prepare).toHaveBeenCalledTimes(1);
        await prepareInitialRoutedRuntime(adopted);
        expect(prepare).toHaveBeenCalledTimes(2);
      } finally { adopted.dispose(); }
    } finally {
      script?.remove();
      setActiveRouteRuntime(previous);
      runtime.dispose();
    }
  });

  it('follows a direct-entry redirect before mounting the destination', async () => {
    registerRoutedPreparation({ id: 'initial-redirect', server: false, prepare: () => redirectRoute('/login') });
    const runtime = createRouteRuntime({
      environment: {},
      routeHistory: createMemoryRouteHistory({ initialEntries: ['/private'] }),
      routes: [
        { id: 'private', pattern: '/private', metadata: { preparations: ['initial-redirect'] } },
        { id: 'login', pattern: '/login' },
      ],
    });
    const previous = setActiveRouteRuntime(runtime);
    try {
      await prepareInitialRoute();
      expect(runtime.route.pathname).toBe('/login');
    } finally {
      setActiveRouteRuntime(previous);
      runtime.dispose();
    }
  });

  function trackedBrowser() {
    const entries: Array<{ href: string; state: unknown }> = [{ href: 'http://localhost/', state: null }];
    let index = 0;
    const listeners = new Map<string, EventListener>();
    const go = vi.fn();
    const history = {
      get state() { return entries[index]!.state; },
      scrollRestoration: 'auto',
      replaceState: vi.fn((state: unknown, _title: string, href: string | URL) => {
        entries[index] = { href: new URL(href, entries[index]!.href).href, state };
      }),
      pushState: vi.fn((state: unknown, _title: string, href: string | URL) => {
        const entry = { href: new URL(href, entries[index]!.href).href, state };
        entries.splice(++index, entries.length, entry);
      }),
      go,
    } as unknown as History;
    const location = { get href() { return entries[index]!.href; } } as Location;
    const environment: RouteEnvironment = {
      history, location,
      addEventListener: (type, listener) => { listeners.set(type, listener); },
      removeEventListener: type => { listeners.delete(type); },
    };
    return {
      environment, history, entries, go,
      get index() { return index; },
      pop(to: number) {
        index = to;
        listeners.get('popstate')?.(new Event('popstate'));
      },
    };
  }

  it('prepares native back/forward before publishing the selected page', async () => {
    const browser = trackedBrowser();
    let release!: () => void;
    let gated = false;
    registerRoutedPreparation({
      id: 'native-pop-gate', server: false,
      prepare: () => gated ? new Promise<void>(resolve => { release = resolve; }) : undefined,
    });
    const runtime = createRouteRuntime({ environment: browser.environment, routes: [
      { id: 'first', pattern: '/first', metadata: { preparations: ['native-pop-gate'] } },
      { id: 'second', pattern: '/second' },
    ] });
    runtime.connect();
    const first = runtime.navigate('/first');
    if (first.status === 'preparing') await first.finished;
    runtime.navigate('/second');
    gated = true;
    browser.pop(1);
    expect(runtime.route.pathname).toBe('/second');
    await waitFor(() => expect(release).toBeTypeOf('function'));
    release();
    await waitFor(() => expect(runtime.route.pathname).toBe('/first'));
    expect(browser.history.pushState).toHaveBeenCalledTimes(2);
    runtime.dispose();
  });

  it('recovers a blocked native pop by traversal, without inserting a duplicate entry', () => {
    const browser = trackedBrowser();
    const runtime = createRouteRuntime({ environment: browser.environment });
    runtime.connect();
    runtime.navigate('/first');
    runtime.navigate('/second');
    runtime.blockNavigation(() => false);
    browser.pop(1);
    expect(runtime.route.pathname).toBe('/second');
    expect(browser.go).toHaveBeenLastCalledWith(1);
    browser.pop(2); // Recovery pop is acknowledged without running blockers again.
    expect(runtime.route.pathname).toBe('/second');
    expect(browser.history.pushState).toHaveBeenCalledTimes(2);
    runtime.dispose();
  });

  it('recovers failed native preparation and retries the same history entry', async () => {
    const browser = trackedBrowser();
    let fail = false;
    registerRoutedPreparation({
      id: 'native-failure', server: false,
      prepare: () => { if (fail) throw new Error('offline'); return 'ready'; },
    });
    const runtime = createRouteRuntime({ environment: browser.environment, routes: [
      { id: 'first', pattern: '/first', metadata: { preparations: ['native-failure'] } },
      { id: 'second', pattern: '/second' },
    ] });
    runtime.connect();
    const first = runtime.navigate('/first');
    if (first.status === 'preparing') await first.finished;
    runtime.navigate('/second');
    let retry: (() => ReturnType<typeof runtime.navigate>) | undefined;
    runtime.subscribeNavigation(event => { if (event.phase === 'error') retry = event.retry; });
    fail = true;
    browser.pop(1);
    await waitFor(() => expect(retry).toBeTypeOf('function'));
    expect(browser.go).toHaveBeenLastCalledWith(1);
    expect(runtime.route.pathname).toBe('/second');
    browser.pop(2);
    fail = false;
    const result = retry!();
    expect(result.status).toBe('preparing');
    expect(retry!()).toBe(result);
    expect(browser.go).toHaveBeenLastCalledWith(-1);
    browser.pop(1);
    if (result.status === 'preparing') await result.finished;
    expect(runtime.route.pathname).toBe('/first');
    expect(browser.history.pushState).toHaveBeenCalledTimes(2);
    runtime.dispose();
  });

  it('queues retry until an in-flight history recovery has returned to the committed entry', async () => {
    const browser = trackedBrowser();
    let fail = false;
    registerRoutedPreparation({ id: 'immediate-pop-retry', server: false,
      prepare: () => { if (fail) throw new Error('offline'); return 'ready'; } });
    const runtime = createRouteRuntime({ environment: browser.environment, routes: [
      { id: 'first', pattern: '/first', metadata: { preparations: ['immediate-pop-retry'] } },
      { id: 'second', pattern: '/second' },
    ] });
    runtime.connect();
    const first = runtime.navigate('/first');
    if (first.status === 'preparing') await first.finished;
    runtime.navigate('/second');
    let retried: ReturnType<typeof runtime.navigate> | undefined;
    runtime.subscribeNavigation(event => {
      if (event.phase !== 'error') return;
      fail = false;
      retried = event.retry!();
    });
    fail = true;
    browser.pop(1);
    await waitFor(() => expect(retried?.status).toBe('preparing'));
    expect(browser.go).toHaveBeenCalledTimes(1);
    expect(browser.go).toHaveBeenLastCalledWith(1);
    browser.pop(2);
    expect(browser.go).toHaveBeenLastCalledWith(-1);
    browser.pop(1);
    if (retried?.status === 'preparing') await retried.finished;
    expect(runtime.route.pathname).toBe('/first');
    runtime.dispose();
  });

  it('keeps tracked indexes consistent when pushing after a recovered pop', () => {
    const browser = trackedBrowser();
    const runtime = createRouteRuntime({ environment: browser.environment });
    runtime.connect();
    runtime.navigate('/first');
    runtime.navigate('/second');
    const unblock = runtime.blockNavigation(() => false);
    browser.pop(1);
    browser.pop(2);
    unblock();
    runtime.navigate('/third');
    expect(browser.index).toBe(3);
    expect(browser.history.state.__aw_index).toBe(3);
    runtime.dispose();
  });

  it('does not let a slow native pop overwrite a newer controlled navigation', async () => {
    const browser = trackedBrowser();
    let gated = false;
    let release!: () => void;
    registerRoutedPreparation({
      id: 'superseded-native-pop', server: false,
      prepare: () => gated ? new Promise<void>(resolve => { release = resolve; }) : undefined,
    });
    const runtime = createRouteRuntime({ environment: browser.environment, routes: [
      { id: 'first', pattern: '/first', metadata: { preparations: ['superseded-native-pop'] } },
      { id: 'second', pattern: '/second' },
      { id: 'third', pattern: '/third' },
    ] });
    runtime.connect();
    const first = runtime.navigate('/first');
    if (first.status === 'preparing') await first.finished;
    runtime.navigate('/second');
    gated = true;
    browser.pop(1);
    await waitFor(() => expect(release).toBeTypeOf('function'));
    runtime.navigate('/third');
    release();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(runtime.route.pathname).toBe('/third');
    expect(browser.go).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('does not rerun routed preparation for a hash-only navigation', async () => {
    const prepare = vi.fn(() => 'ready');
    registerRoutedPreparation({ id: 'hash-only', server: false, prepare });
    const runtime = createRouteRuntime({ environment: {}, routes: [
      { id: 'docs', pattern: '/docs', metadata: { preparations: ['hash-only'] } },
    ] });
    const first = runtime.navigate('/docs');
    if (first.status === 'preparing') await first.finished;
    expect(runtime.navigateRelative('#section').status).toBe('completed');
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(runtime.route.hash).toBe('#section');
    runtime.dispose();
  });

  it('keeps the query for a relative hash, as a link to #x does, and replaces it for a relative query', () => {
    const runtime = createRouteRuntime({
      environment: {},
      routeHistory: createMemoryRouteHistory({ initialEntries: ['/posts/1?tab=top'] }),
      routes: [{ id: 'post', pattern: '/posts/:id' }],
    });
    const at = () => `${runtime.route.pathname}${runtime.route.search}${runtime.route.hash}`;

    runtime.navigateRelative('#comments');
    expect(at()).toBe('/posts/1?tab=top#comments');
    runtime.navigateRelative('', { hash: 'top' });
    expect(at()).toBe('/posts/1?tab=top#top');
    runtime.navigateRelative('');
    expect(at()).toBe('/posts/1?tab=top');

    runtime.navigateRelative('?tab=new');
    expect(at()).toBe('/posts/1?tab=new');
    runtime.navigateRelative('#end', { from: '/posts/2' });
    expect(at()).toBe('/posts/2#end');
    runtime.dispose();
  });

  it('keeps the same matches and params through a query or hash change, and not a new param', () => {
    // What reads them sees the same objects, so no route region works out its identity again.
    const runtime = createRouteRuntime({
      environment: {},
      routeHistory: createMemoryRouteHistory({ initialEntries: ['/posts/1'] }),
      routes: [{ id: 'post', pattern: '/posts/:id' }],
    });
    const matches = runtime.route.matches;
    const params = runtime.route.params;

    runtime.navigate('/posts/1', { query: { tab: 'new' } });
    runtime.navigate('/posts/1', { query: { tab: 'top' }, hash: 'comments' });
    expect(runtime.route.search).toBe('?tab=top');
    expect(runtime.route.hash).toBe('#comments');
    expect(runtime.route.matches).toBe(matches);
    expect(runtime.route.params).toBe(params);

    runtime.navigate('/posts/2');
    expect(runtime.route.matches).not.toBe(matches);
    expect(runtime.route.matches[0]!.pathname).toBe('/posts/2');
    expect(runtime.route.params).toEqual({ id: '2' });
    runtime.dispose();
  });

  it('reruns preparation when a hash navigation also changes route state', async () => {
    const prepare = vi.fn(() => 'ready');
    registerRoutedPreparation({ id: 'hash-state', server: false, prepare });
    const runtime = createRouteRuntime({ environment: {}, routes: [
      { id: 'docs', pattern: '/docs', metadata: { preparations: ['hash-state'] } },
    ] });
    const first = runtime.navigate('/docs');
    if (first.status === 'preparing') await first.finished;
    const changed = runtime.navigateRelative('#section', { state: 42 });
    expect(changed.status).toBe('preparing');
    if (changed.status === 'preparing') await changed.finished;
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(runtime.route.state).toBe(42);
    runtime.dispose();
  });

  it('redirects a prepared memory-history pop to the blocker destination', async () => {
    const prepare = vi.fn(() => 'authorized');
    registerRoutedPreparation({ id: 'history-redirect', server: false, prepare });
    const history = createMemoryRouteHistory({ initialEntries: ['/private', '/current'] });
    const runtime = createRouteRuntime({ environment: {}, routeHistory: history, routes: [
      { id: 'private', pattern: '/private' }, { id: 'current', pattern: '/current' },
      { id: 'login', pattern: '/login', metadata: { preparations: ['history-redirect'] } },
    ] });
    runtime.blockNavigation(navigation => navigation.to.pathname === '/private' ? redirectRoute('/login') : true);
    const result = runtime.back();
    if (result?.status !== 'preparing') throw new Error('expected login preparation');
    await result.finished;
    expect(runtime.route.pathname).toBe('/login');
    expect(history.location.href).toContain('/login');
    expect(prepare).toHaveBeenCalledTimes(1);
    runtime.dispose();
    history.destroy();
  });

  it('makes a stale navigation retry inert after another destination wins', async () => {
    registerRoutedPreparation({ id: 'stale-retry', server: false, prepare: () => { throw new Error('offline'); } });
    const runtime = createRouteRuntime({ environment: {}, routes: [
      { id: 'bad', pattern: '/bad', metadata: { preparations: ['stale-retry'] } },
      { id: 'good', pattern: '/good' },
    ] });
    let retry!: () => ReturnType<typeof runtime.navigate>;
    runtime.subscribeNavigation(event => { if (event.phase === 'error') retry = event.retry!; });
    const result = runtime.navigate('/bad');
    if (result.status === 'preparing') await expect(result.finished).rejects.toThrow('offline');
    runtime.navigate('/good');
    expect(retry().status).toBe('blocked');
    expect(runtime.route.pathname).toBe('/good');
    runtime.dispose();
  });

  it('supersedes memory traversal even when the newer traversal needs no preparation', async () => {
    let release!: () => void;
    registerRoutedPreparation({ id: 'slow-back', server: false,
      prepare: () => new Promise<void>(resolve => { release = resolve; }) });
    const history = createMemoryRouteHistory({ initialEntries: ['/slow', '/current', '/forward'], initialIndex: 1 });
    const runtime = createRouteRuntime({ routeHistory: history, environment: {}, routes: [
      { id: 'slow', pattern: '/slow', metadata: { preparations: ['slow-back'] } },
      { id: 'current', pattern: '/current' }, { id: 'forward', pattern: '/forward' },
    ] });
    const slow = runtime.back();
    if (slow?.status !== 'preparing') throw new Error('expected preparation');
    const rejected = slow.finished.then(() => { throw new Error('Expected promise rejection'); }, error => error);
    await waitFor(() => expect(release).toBeTypeOf('function'));
    expect(runtime.forward()?.status).toBe('completed');
    release();
    expect(await rejected).toMatchObject({ name: 'AbortError' });
    expect(runtime.route.pathname).toBe('/forward');
    expect(history.location.index).toBe(2);
    runtime.dispose();
    history.destroy();
  });
  it('prepares routed data before committing a controlled navigation', async () => {
    let release!: (value: { title: string }) => void;
    const prepared = new Promise<{ title: string }>(resolve => {
      release = resolve;
    });
    registerRoutedPreparation({
      id: 'report-data',
      server: false,
      prepare: context => {
        expect(context.params).toEqual({ reportId: '42' });
        expect(context.url.pathname).toBe('/reports/42');
        return prepared;
      },
    });
    const runtime = createRouteRuntime({
      environment: {},
      routes: [{
        id: 'report',
        pattern: '/reports/:reportId',
        metadata: { preparations: ['report-data'] },
      }],
    });
    const phases: string[] = [];
    runtime.subscribeNavigation(event => phases.push(event.phase));

    const result = runtime.navigate('/reports/:reportId', {
      params: { reportId: 42 },
    });
    expect(result.status).toBe('preparing');
    expect(runtime.route.pathname).toBe('/');
    expect(phases).toEqual(['start', 'prepare']);

    release({ title: 'Prepared' });
    if (result.status !== 'preparing') throw new Error('expected preparation');
    await expect(result.finished).resolves.toMatchObject({ status: 'completed' });
    expect(runtime.route.pathname).toBe('/reports/42');
    expect(phases).toEqual(['start', 'prepare', 'complete']);
    runtime.dispose();
  });

  it('does not let a superseded preparation commit over newer navigation', async () => {
    let release!: () => void;
    registerRoutedPreparation({
      id: 'slow-route-data',
      server: false,
      prepare: () => new Promise<void>(resolve => { release = resolve; }),
    });
    const runtime = createRouteRuntime({
      environment: {},
      routes: [
        {
          id: 'slow',
          pattern: '/slow',
          metadata: { preparations: ['slow-route-data'] },
        },
        { id: 'newer', pattern: '/newer' },
      ],
    });

    const slow = runtime.navigate('/slow');
    expect(slow.status).toBe('preparing');
    if (slow.status !== 'preparing') throw new Error('expected preparation');
    const completion = slow.finished.then(() => { throw new Error('Expected promise rejection'); }, error => error);
    await waitFor(() => expect(release).toBeTypeOf('function'));
    expect(runtime.navigate('/newer').status).toBe('completed');
    release();
    expect(await completion).toMatchObject({ name: 'AbortError' });
    expect(runtime.route.pathname).toBe('/newer');
    runtime.dispose();
  });

  it('logs failed route loads via console.error when no navigation error listener is registered', async () => {
    const boom = new Error('broken route chunk');
    const runtime = createRouteRuntime({
      environment: {},
      routes: [
        { id: 'home', pattern: '/' },
        {
          id: 'broken',
          pattern: '/broken',
          metadata: {
            componentKey: './Broken.tsx#Broken',
            moduleLoader: () => Promise.reject(boom),
          },
        },
      ],
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const attempt = runtime.navigate('/broken');
      expect(attempt.status).toBe('preparing');
      if (attempt.status !== 'preparing') throw new Error('expected preparation');
      await expect(attempt.finished).rejects.toBe(boom);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(String(spy.mock.calls[0]?.[0])).toContain('/broken');
      expect(spy.mock.calls[0]?.[1]).toBe(boom);

      // Once an app subscribes to navigation errors, the router delegates reporting to it.
      const seen: unknown[] = [];
      const unsubscribe = runtime.subscribeNavigation(event => {
        if (event.phase === 'error') seen.push(event.error);
      });
      const second = runtime.navigate('/broken');
      if (second.status !== 'preparing') throw new Error('expected preparation');
      await expect(second.finished).rejects.toBe(boom);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(seen).toEqual([boom]);
      unsubscribe();
    } finally {
      spy.mockRestore();
      runtime.dispose();
    }
  });

  it('retains the plain routed state object across visits and transport', async () => {
    const visits: number[] = [];
    registerRoutedPreparation({
      id: 'persistent-route-state',
      server: false,
      prepare: context => {
        const next = Number(context.routeState.visits ?? 0) + 1;
        context.routeState.visits = next;
        context.routeState.localOnly = () => 'not transported';
        visits.push(next);
        return { visits: next };
      },
    });
    const routes = [
      {
        id: 'stateful',
        pattern: '/stateful',
        metadata: { preparations: ['persistent-route-state'] },
      },
      { id: 'elsewhere', pattern: '/elsewhere' },
    ] as const;
    const runtime = createRouteRuntime({ environment: {}, routes });

    const first = runtime.navigate('/stateful');
    if (first.status !== 'preparing') throw new Error('expected preparation');
    await first.finished;
    runtime.navigate('/elsewhere');
    const second = runtime.navigate('/stateful');
    if (second.status !== 'preparing') throw new Error('expected preparation');
    await second.finished;

    expect(visits).toEqual([1, 2]);
    const serialized = serializeRoutedPreparationState(runtime)!;
    expect(serialized.entries[0]).toMatchObject({
      data: { visits: 2 },
      state: { visits: 2 },
    });
    expect(serialized.entries[0]!.state).not.toHaveProperty('localOnly');

    const adopted = createRouteRuntime({ environment: {}, routes });
    restoreRoutedPreparationState(adopted, serialized);
    expect(serializeRoutedPreparationState(adopted)).toEqual(serialized);
    runtime.dispose();
    adopted.dispose();
  });

  it('keeps preparation state separate for two route instances of one component', async () => {
    const visits: string[] = [];
    registerRoutedPreparation({
      id: 'shared-report-preparation',
      server: false,
      prepare: ({ routeState, url }) => {
        routeState.visits = Number(routeState.visits ?? 0) + 1;
        visits.push(`${url.pathname}:${routeState.visits}`);
        return routeState.visits;
      },
    });
    const runtime = createRouteRuntime({
      environment: {},
      routes: [
        { id: 'reports', pattern: '/reports', metadata: { preparations: ['shared-report-preparation'] } },
        { id: 'admin-reports', pattern: '/admin/reports', metadata: { preparations: ['shared-report-preparation'] } },
      ],
    });
    for (const path of ['/reports', '/admin/reports', '/reports']) {
      const result = runtime.navigate(path);
      if (result.status !== 'preparing') throw new Error('expected preparation');
      await result.finished;
    }
    expect(visits).toEqual(['/reports:1', '/admin/reports:1', '/reports:2']);
    runtime.dispose();
  });

  it('sends only JSON-safe state keys to server-backed preparation', async () => {
    registerRoutedPreparation({
      id: 'state-transport-boundary',
      server: false,
      prepare: context => {
        context.routeState.visits = 1;
        context.routeState.circular = context.routeState;
        return { initialized: true };
      },
    });
    const runtime = createRouteRuntime({
      environment: {},
      routes: [
        {
          id: 'remote',
          pattern: '/remote',
          metadata: { preparations: ['state-transport-boundary'] },
        },
        { id: 'elsewhere', pattern: '/elsewhere' },
      ],
    });
    const initialized = runtime.navigate('/remote');
    if (initialized.status !== 'preparing') {
      throw new Error('expected preparation');
    }
    await initialized.finished;
    runtime.navigate('/elsewhere');

    registerRoutedPreparation({
      id: 'state-transport-boundary',
      server: true,
    });
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(
      (async (_input: RequestInfo | URL, init?: RequestInit) => {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          state: { visits: 1 },
        });
        return Response.json({
          kind: 'data',
          data: { initialized: true },
          state: { visits: 2 },
        });
      }) as unknown as typeof globalThis.fetch,
    );

    const remote = runtime.navigate('/remote');
    if (remote.status !== 'preparing') throw new Error('expected preparation');
    await remote.finished;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(serializeRoutedPreparationState(runtime)?.entries[0]?.state)
      .toEqual({ visits: 2 });
    runtime.dispose();
  });

  it('publishes retry through the existing error navigation event', async () => {
    registerRoutedPreparation({
      id: 'retry-route-data',
      server: false,
      prepare: context => {
        const attempts = Number(context.routeState.attempts ?? 0) + 1;
        context.routeState.attempts = attempts;
        if (attempts === 1) throw new Error('temporary failure');
        return { attempts };
      },
    });
    const runtime = createRouteRuntime({
      environment: {},
      routes: [{
        id: 'retry',
        pattern: '/retry',
        metadata: { preparations: ['retry-route-data'] },
      }],
    });
    let retry: (() => ReturnType<typeof runtime.navigate>) | undefined;
    runtime.subscribeNavigation(event => {
      if (event.phase === 'error') retry = event.retry;
    });

    const failed = runtime.navigate('/retry');
    if (failed.status !== 'preparing') throw new Error('expected preparation');
    await expect(failed.finished).rejects.toThrow('temporary failure');
    expect(runtime.route.pathname).toBe('/');
    expect(retry).toBeTypeOf('function');

    const retried = retry!();
    if (retried.status !== 'preparing') throw new Error('expected preparation');
    await expect(retried.finished).resolves.toMatchObject({ status: 'completed' });
    expect(runtime.route.pathname).toBe('/retry');
    runtime.dispose();
  });

  it('uses the Navigation API as the primary navigation boundary', () => {
    let listener: EventListener | null = null;
    const intercept = vi.fn();
    const navigation: NavigationController = {
      addEventListener: vi.fn((_type, next) => { listener = next; }),
      removeEventListener: vi.fn((_type, current) => {
        if (listener === current) listener = null;
      }),
      navigate: vi.fn((href, options) => {
        const event = Object.assign(new Event('navigate'), {
          canIntercept: true,
          destination: {
            url: href,
            getState: () => options?.state,
          },
          downloadRequest: null,
          hashChange: false,
          navigationType: options?.history === 'replace' ? 'replace' : 'push',
          intercept,
        }) as NavigationEventLike;
        listener?.(event);
      }),
      back: vi.fn(),
      forward: vi.fn(),
    };
    const historyPush = vi.spyOn(window.history, 'pushState');
    const runtime = createRouteRuntime({
      location: window.location,
      history: window.history,
      navigation,
    });
    const disconnect = runtime.connect();

    expect(supportsNavigationAPI({ navigation })).toBe(true);
    runtime.navigate('/docs/:section', {
      params: { section: 'compiler' },
      state: { via: 'navigation-api' },
    });

    expect(navigation.navigate).toHaveBeenCalledWith(
      'http://localhost:3000/docs/compiler',
      { history: 'push', state: { via: 'navigation-api' } },
    );
    expect(runtime.route.pathname).toBe('/docs/compiler');
    expect(runtime.route.state).toEqual({ via: 'navigation-api' });
    expect(intercept).toHaveBeenCalledTimes(1);
    // Focus stays where the user left it, a sidebar link that is still on the page included,
    // instead of the browser's reset to the top of the document after every navigation.
    expect(intercept).toHaveBeenCalledWith(expect.objectContaining({
      scroll: 'manual',
      focusReset: 'manual',
    }));
    expect(historyPush).not.toHaveBeenCalled();

    disconnect();
    runtime.dispose();
  });

  it('observes ordinary same-origin navigation through the Navigation API', () => {
    let listener: EventListener | null = null;
    const intercept = vi.fn();
    const navigation: NavigationController = {
      addEventListener: (_type, next) => { listener = next; },
      removeEventListener: () => { listener = null; },
      navigate: vi.fn(),
      back: vi.fn(),
      forward: vi.fn(),
    };
    const runtime = createRouteRuntime({
      location: window.location,
      history: window.history,
      navigation,
    });
    runtime.connect();

    (listener as EventListener | null)?.(Object.assign(new Event('navigate'), {
      canIntercept: true,
      destination: { url: 'http://localhost:3000/from-anchor' },
      downloadRequest: null,
      hashChange: false,
      navigationType: 'push',
      intercept,
    }) as NavigationEventLike);

    expect(runtime.route.pathname).toBe('/from-anchor');
    expect(intercept).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });

  it('prepares direct Navigation API destinations before internal commitment', async () => {
    let listener: EventListener | null = null;
    let release!: () => void;
    registerRoutedPreparation({
      id: 'navigation-api-data',
      server: false,
      prepare: () => new Promise<void>(resolve => { release = resolve; }),
    });
    const navigation: NavigationController = {
      addEventListener: (_type, next) => { listener = next; },
      removeEventListener: () => { listener = null; },
      navigate: vi.fn(),
      back: vi.fn(),
      forward: vi.fn(),
    };
    const runtime = createRouteRuntime({
      environment: {
        location: window.location,
        history: window.history,
        navigation,
      },
      routes: [{
        id: 'prepared',
        pattern: '/prepared',
        metadata: { preparations: ['navigation-api-data'] },
      }],
    });
    runtime.connect();
    const event = Object.assign(new Event('navigate', { cancelable: true }), {
      canIntercept: true,
      destination: { url: 'http://localhost:3000/prepared' },
      downloadRequest: null,
      hashChange: false,
      navigationType: 'push',
      intercept: vi.fn(),
    }) as NavigationEventLike;

    (listener as EventListener | null)?.(event);
    expect(event.defaultPrevented).toBe(true);
    expect(runtime.route.pathname).toBe('/');

    await waitFor(() => expect(release).toBeTypeOf('function'));
    release();
    await waitFor(() => expect(runtime.route.pathname).toBe('/prepared'));
    expect(navigation.navigate).toHaveBeenCalledWith(
      'http://localhost:3000/prepared',
      { history: 'push', state: null },
    );
    runtime.dispose();
  });

  it('does not intercept ineligible Navigation API events and owns eligible hash scrolling', () => {
    let listener: EventListener | null = null;
    const intercept = vi.fn();
    const navigation: NavigationController = {
      addEventListener: (_type, next) => { listener = next; },
      removeEventListener: () => { listener = null; },
      navigate: vi.fn(),
      back: vi.fn(),
      forward: vi.fn(),
    };
    const runtime = createRouteRuntime({
      location: window.location,
      history: window.history,
      navigation,
    });
    runtime.connect();
    const dispatch = (overrides: Partial<NavigationEventLike>) => {
      (listener as EventListener | null)?.(Object.assign(new Event('navigate'), {
        canIntercept: true,
        destination: { url: 'http://localhost:3000/next' },
        downloadRequest: null,
        hashChange: false,
        navigationType: 'push',
        intercept,
        ...overrides,
      }) as NavigationEventLike);
    };

    dispatch({ canIntercept: false });
    dispatch({ destination: { url: 'https://example.com/external' } });
    dispatch({ downloadRequest: '' });
    dispatch({ formData: new FormData() });
    expect(runtime.route.pathname).toBe('/');
    expect(intercept).not.toHaveBeenCalled();

    dispatch({
      destination: { url: 'http://localhost:3000/#section' },
      hashChange: true,
    });
    expect(runtime.route.hash).toBe('#section');
    expect(intercept).toHaveBeenCalledWith(expect.objectContaining({ scroll: 'manual', focusReset: 'manual' }));
    runtime.dispose();
  });

  it('lets a reload load the document again instead of intercepting it', () => {
    // `location.reload()` fires a reload navigate event that can be intercepted. Taking it turned
    // the reload into a same-document navigation, so Vite's reload that clears its error overlay
    // never happened, and the overlay stayed until a reload from the browser itself.
    let listener: EventListener | null = null;
    const intercept = vi.fn();
    const navigation: NavigationController = {
      addEventListener: (_type, next) => { listener = next; },
      removeEventListener: () => { listener = null; },
      navigate: vi.fn(),
      back: vi.fn(),
      forward: vi.fn(),
    };
    const runtime = createRouteRuntime({ location: window.location, history: window.history, navigation });
    runtime.connect();
    const event = Object.assign(new Event('navigate', { cancelable: true }), {
      canIntercept: true,
      destination: { url: window.location.href },
      downloadRequest: null,
      hashChange: false,
      navigationType: 'reload',
      intercept,
    }) as NavigationEventLike;

    (listener as EventListener | null)?.(event);
    expect(intercept).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    runtime.dispose();
  });

  it('leaves a `rel="external"` link to the browser, with the Navigation API too', async () => {
    // A link to a route only the server answers, such as signing in with GitHub, was taken for a
    // page of the app, which showed its "not found" page.
    let listener: EventListener | null = null;
    const intercept = vi.fn();
    const navigation: NavigationController = {
      addEventListener: (_type, next) => { listener = next; },
      removeEventListener: () => { listener = null; },
      navigate: vi.fn(),
      back: vi.fn(),
      forward: vi.fn(),
    };
    const runtime = createRouteRuntime({
      location: window.location,
      history: window.history,
      navigation,
      addEventListener: (type, next, capture) => window.addEventListener(type, next, capture),
      removeEventListener: (type, next, capture) => window.removeEventListener(type, next, capture),
    });
    runtime.connect();
    const link = document.createElement('a');
    link.href = '/api/auth/oauth/github';
    link.innerHTML = '<span>Continue with GitHub</span>';
    document.body.append(link);
    const navigate = (sourceElement?: Element, url = link.href) => {
      (listener as EventListener | null)?.(Object.assign(new Event('navigate', { cancelable: true }), {
        canIntercept: true,
        destination: { url },
        downloadRequest: null,
        hashChange: false,
        navigationType: 'push',
        intercept,
        ...(sourceElement === undefined ? {} : { sourceElement }),
      }) as NavigationEventLike);
      const taken = intercept.mock.calls.length > 0;
      intercept.mockClear();
      return taken;
    };
    const click = () => link.firstElementChild!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    link.rel = 'noopener external';
    expect(navigate(link)).toBe(false);
    // A browser that doesn't say which link it follows.
    click();
    expect(navigate()).toBe(false);
    // Only for that click: a later navigation is the app's again.
    await new Promise(resolve => setTimeout(resolve));
    expect(navigate()).toBe(true);
    // The browser follows it as well when a handler keeps the click from going further up.
    link.addEventListener('click', event => event.stopPropagation(), { once: true });
    click();
    expect(navigate()).toBe(false);
    // Somewhere else, which such a handler went to itself, is the app's.
    click();
    expect(navigate(undefined, `${window.location.origin}/elsewhere`)).toBe(true);
    await new Promise(resolve => setTimeout(resolve));

    link.rel = '';
    expect(navigate(link)).toBe(true);
    link.remove();
    runtime.dispose();
  });

  it('does not apply the pre-connection fallback after an ineligible navigate event', () => {
    let listener: EventListener | null = null;
    const navigation: NavigationController = {
      addEventListener: (_type, next) => { listener = next; },
      removeEventListener: () => { listener = null; },
      navigate: vi.fn(href => {
        (listener as EventListener | null)?.(Object.assign(new Event('navigate'), {
          canIntercept: false,
          destination: { url: href },
          downloadRequest: null,
          hashChange: false,
          navigationType: 'push',
          intercept: vi.fn(),
        }) as NavigationEventLike);
      }),
      back: vi.fn(),
      forward: vi.fn(),
    };
    const runtime = createRouteRuntime({
      location: window.location,
      history: window.history,
      navigation,
    });
    runtime.connect();

    runtime.navigate('/browser-owned');

    expect(runtime.route.pathname).toBe('/');
    runtime.dispose();
  });

  it('exposes stable getter-backed location state', () => {
    window.history.replaceState({ from: 'test' }, '', '/docs?tab=api#intro');
    const runtime = createRouteRuntime(browserEnvironment());
    const identity = runtime.route;

    expect(runtime.route.pathname).toBe('/docs');
    expect(runtime.route.query.get('tab')).toBe('api');
    expect(runtime.route.hash).toBe('#intro');
    expect(runtime.route.state).toEqual({ from: 'test' });
    expect(Object.isFrozen(runtime.route.query)).toBe(true);
    expect(runtime.route.query).not.toHaveProperty('set');

    runtime.setLocation('/settings');
    expect(runtime.route).toBe(identity);
    expect(runtime.route.pathname).toBe('/settings');
    runtime.dispose();
  });

  it('pushes and replaces browser entries with structured destinations', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    const push = vi.spyOn(window.history, 'pushState');
    const replace = vi.spyOn(window.history, 'replaceState');

    runtime.navigate('/organizations/:organizationId', {
      params: { organizationId: 'acme' },
      query: { tab: 'members' },
      state: { source: 'test' },
    });
    expect(runtime.route.pathname).toBe('/organizations/acme');
    expect(runtime.route.query.get('tab')).toBe('members');
    expect(runtime.route.navigationType).toBe('push');
    expect(runtime.route.state).toEqual({ source: 'test' });
    expect(push).toHaveBeenCalledTimes(1);

    runtime.navigate('/login', { replace: true });
    expect(runtime.route.pathname).toBe('/login');
    expect(runtime.route.navigationType).toBe('replace');
    expect(replace).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });

  it('keeps state-only Navigation API changes before connection', () => {
    const navigation: NavigationController = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      navigate: vi.fn(),
      back: vi.fn(),
      forward: vi.fn(),
    };
    const runtime = createRouteRuntime({
      location: window.location,
      history: window.history,
      navigation,
    });

    runtime.navigate('/', { state: { changed: true } });

    expect(runtime.route.pathname).toBe('/');
    expect(runtime.route.state).toEqual({ changed: true });
    expect(runtime.route.navigationType).toBe('push');
    runtime.dispose();
  });

  it('intercepts eligible same-origin anchors in the history fallback', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    const push = vi.spyOn(window.history, 'pushState');
    const disconnect = runtime.connect();
    const anchor = document.createElement('a');
    anchor.href = '/from-link?tab=router';
    anchor.textContent = 'Router';
    document.body.append(anchor);
    const click = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
    });

    anchor.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(true);
    expect(runtime.route.pathname).toBe('/from-link');
    expect(runtime.route.query.get('tab')).toBe('router');
    expect(push).toHaveBeenCalledTimes(1);
    anchor.remove();
    disconnect();
    runtime.dispose();
  });

  it('leaves modified, external, download, target, and hash anchors to the browser', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    runtime.connect();
    const cases: Array<{ href: string; configure?: (anchor: HTMLAnchorElement) => void; ctrl?: boolean }> = [
      { href: '/modified', ctrl: true },
      { href: 'https://example.com/external' },
      { href: '/download', configure: anchor => anchor.setAttribute('download', '') },
      { href: '/new-tab', configure: anchor => { anchor.target = '_blank'; } },
      { href: '#section' },
    ];

    for (const testCase of cases) {
      const anchor = document.createElement('a');
      anchor.href = testCase.href;
      testCase.configure?.(anchor);
      document.body.append(anchor);
      const click = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
        ctrlKey: testCase.ctrl ?? false,
      });
      anchor.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(false);
      anchor.remove();
    }

    expect(runtime.route.pathname).toBe('/');
    runtime.dispose();
  });

  it('aborts the previous location boundary on navigation', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    const previous = runtime.route.signal;

    runtime.navigate('/next');

    expect(previous.aborted).toBe(true);
    expect(runtime.route.signal).not.toBe(previous);
    expect(runtime.route.signal.aborted).toBe(false);
    runtime.dispose();
  });

  it('makes a location signal and an abort reason only when needed, and aborts a read signal on disposal', () => {
    // Since 2026-12-12 the controller is made on the first read, so a server render, which reads
    // none, builds no abort reason when it is disposed.
    const abort = spyOn(AbortController.prototype, 'abort');
    // Nor an abort reason for a preparation or history retry that is not waiting.
    const Native = globalThis.DOMException;
    let made = 0;
    globalThis.DOMException = class extends Native {
      constructor(...args: ConstructorParameters<typeof DOMException>) {
        super(...args);
        made++;
      }
    } as typeof DOMException;
    try {
      const unread = createRouteRuntime(browserEnvironment());
      unread.navigate('/next');
      made = 0;
      unread.dispose();
      expect(abort).not.toHaveBeenCalled();
      expect(made).toBe(0);
      // A signal read after disposal is aborted, as before.
      expect(unread.route.signal.aborted).toBe(true);

      const read = createRouteRuntime(browserEnvironment());
      const signal = read.route.signal;
      read.dispose();
      expect(signal.aborted).toBe(true);
    } finally {
      abort.mockRestore();
      globalThis.DOMException = Native;
    }
  });

  it('publishes an active nested match chain and merged parameters atomically', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    const listener = vi.fn();
    runtime.subscribe(listener);

    runtime.setMatches([
      {
        id: 'Organization',
        pattern: '/organizations/:organizationId',
        pathname: '/organizations/acme',
        params: { organizationId: 'acme' },
      },
      {
        id: 'Project',
        pattern: '/projects/:projectId',
        pathname: '/organizations/acme/projects/compiler',
        params: { projectId: 'compiler' },
      },
    ]);

    expect(runtime.route.params).toEqual({
      organizationId: 'acme',
      projectId: 'compiler',
    });
    expect(runtime.route.matched?.id).toBe('Project');
    expect(runtime.route.matches).toHaveLength(2);
    expect(listener).toHaveBeenCalledTimes(2);

    runtime.setMatches(runtime.route.matches);
    expect(listener).toHaveBeenCalledTimes(2);
    runtime.dispose();
  });

  it('normalizes active route patterns before comparison', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    const listener = vi.fn();
    runtime.subscribe(listener);

    runtime.setMatches([{
      id: 'Docs',
      pattern: '/docs/',
      pathname: '/docs',
      params: {},
    }]);

    expect(runtime.route.matches[0]?.pattern).toBe('/docs');
    expect(listener).toHaveBeenCalledTimes(2);

    runtime.setMatches([{
      id: 'Docs',
      pattern: '/docs',
      pathname: '/docs',
      params: {},
    }]);

    expect(listener).toHaveBeenCalledTimes(2);
    runtime.dispose();
  });

  it('resolves location and active matches in one subscriber notification', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    const uninstall = runtime.installResolver(location => location.pathname === '/next'
      ? [{
        id: 'Next',
        pattern: '/next',
        pathname: '/next',
        params: {},
      }]
      : []);
    const received: string[] = [];
    runtime.subscribe(value => {
      received.push(`${value.pathname}:${value.matches.length}`);
    });

    runtime.setLocation('/next', 'push');

    expect(received).toEqual(['/:0', '/next:1']);
    expect(runtime.route.matched?.id).toBe('Next');
    expect(() => runtime.setMatches([])).toThrow('structural resolver');
    expect(() => runtime.installResolver(() => [])).toThrow('only have one');

    uninstall();
    expect(runtime.route.matches).toEqual([]);
    runtime.dispose();
  });

  it('rolls back a location transaction when its resolver fails', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    const previousSignal = runtime.route.signal;
    runtime.installResolver(location => {
      if (location.pathname === '/broken') throw new Error('cannot resolve');
      return [];
    });

    expect(() => runtime.setLocation('/broken')).toThrow('cannot resolve');
    expect(runtime.route.pathname).toBe('/');
    expect(runtime.route.signal).toBe(previousSignal);
    expect(previousSignal.aborted).toBe(false);
    runtime.dispose();
  });

  it('requires structural resolvers to remain pure', () => {
    const runtime = createRouteRuntime(browserEnvironment());

    expect(() => runtime.installResolver(() => {
      runtime.setLocation('/reentrant');
      return [];
    })).toThrow('must not mutate router state');
    expect(runtime.route.pathname).toBe('/');

    const uninstall = runtime.installResolver(() => []);
    uninstall();
    runtime.dispose();
  });

  it('does not deliver a stale snapshot after a reentrant match publication', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    const received: string[] = [];
    runtime.subscribe(value => {
      if (value.pathname === '/next' && value.matches.length === 0) {
        runtime.setMatches([{
          id: 'Next',
          pattern: '/next',
          pathname: '/next',
          params: {},
        }]);
      }
    });
    runtime.subscribe(value => {
      if (value.pathname === '/next') {
        received.push(`${value.pathname}:${value.matches.length}`);
      }
    });

    runtime.setLocation('/next');

    expect(received).toEqual(['/next:1']);
    runtime.dispose();
  });

  it('resumes snapshot delivery when a reentrant listener replaces the last subscription', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    const received: string[] = [];
    let unsubscribe = () => {};
    unsubscribe = runtime.subscribe(value => {
      if (value.pathname === '/first') {
        unsubscribe();
        runtime.setLocation('/latest');
        runtime.subscribe(next => received.push(next.pathname));
      }
    });

    runtime.setLocation('/first');

    expect(received).toEqual(['/latest', '/latest']);
    runtime.dispose();
  });

  it('rejects duplicate IDs and parameter shadowing in an active chain', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    expect(() => runtime.setMatches([
      { id: 'Same', pattern: '/a', pathname: '/a', params: {} },
      { id: 'Same', pattern: '/b', pathname: '/a/b', params: {} },
    ])).toThrow("Duplicate active route ID 'Same'");
    expect(() => runtime.setMatches([
      { id: 'Parent', pattern: '/:id', pathname: '/a', params: { id: 'a' } },
      { id: 'Child', pattern: '/:id', pathname: '/a/b', params: { id: 'b' } },
    ])).toThrow("Duplicate active route parameter 'id'");
    expect(() => runtime.setMatches([
      { id: 'Broken', pattern: '/files/*/edit', pathname: '/files/a/edit', params: {} },
    ])).toThrow('must be terminal');
    runtime.dispose();
  });

  it('tracks back/forward changes only while connected', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    const listener = vi.fn();
    runtime.subscribe(listener);
    const disconnect = runtime.connect();

    window.history.pushState({ traversed: true }, '', '/from-browser');
    window.dispatchEvent(new PopStateEvent('popstate', {
      state: { traversed: true },
    }));
    expect(runtime.route.pathname).toBe('/from-browser');
    expect(runtime.route.navigationType).toBe('pop');

    disconnect();
    window.history.pushState(null, '', '/after-disconnect');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(runtime.route.pathname).toBe('/from-browser');
    runtime.dispose();
  });

  it('does not install duplicate browser listeners for nested owners', () => {
    const add = vi.fn();
    const remove = vi.fn();
    const runtime = createRouteRuntime({
      location: window.location,
      history: window.history,
      addEventListener: add,
      removeEventListener: remove,
    });

    const first = runtime.connect();
    const second = runtime.connect();
    expect(add).toHaveBeenCalledTimes(3);

    first();
    expect(remove).not.toHaveBeenCalled();
    second();
    expect(remove).toHaveBeenCalledTimes(3);
    runtime.dispose();
  });

  it('removes installed listeners if initial connection resolution fails', () => {
    const add = vi.fn((type: 'popstate' | 'hashchange' | 'click', listener: EventListener) =>
      window.addEventListener(type, listener));
    const remove = vi.fn((type: 'popstate' | 'hashchange' | 'click', listener: EventListener) =>
      window.removeEventListener(type, listener));
    const runtime = createRouteRuntime({
      location: window.location,
      history: window.history,
      addEventListener: add,
      removeEventListener: remove,
    });
    runtime.installResolver(location => {
      if (location.pathname === '/broken') throw new Error('cannot resolve');
      return [];
    });
    window.history.pushState(null, '', '/broken');

    expect(() => runtime.connect()).toThrow('cannot resolve');
    expect(add).toHaveBeenCalledTimes(3);
    expect(remove).toHaveBeenCalledTimes(3);
    runtime.dispose();
  });

  it('isolates separately created runtimes for SSR and multiple roots', () => {
    const first = createRouteRuntime();
    const second = createRouteRuntime();

    first.setLocation('https://example.test/first');
    second.setLocation('https://example.test/second');

    expect(first.route.pathname).toBe('/first');
    expect(second.route.pathname).toBe('/second');
    expect(first.route.signal).not.toBe(second.route.signal);
    first.dispose();
    second.dispose();
  });

  it('continues notifying listeners when one fails', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    const later = vi.fn();
    runtime.subscribe(value => {
      if (value.pathname === '/next') throw new Error('listener failed');
    });
    runtime.subscribe(later);

    expect(() => runtime.setLocation('/next')).toThrow('listener failed');
    expect(later).toHaveBeenLastCalledWith(expect.objectContaining({
      pathname: '/next',
    }));
    expect(runtime.route.pathname).toBe('/next');
    runtime.dispose();
  });

  it('rejects commands after disposal', () => {
    const runtime = createRouteRuntime(browserEnvironment());
    runtime.dispose();

    expect(() => runtime.connect()).toThrow('disposed');
    expect(() => runtime.subscribe(() => {})).toThrow('disposed');
    expect(() => runtime.installResolver(() => [])).toThrow('disposed');
    expect(() => runtime.navigate('/next')).toThrow('disposed');
    expect(() => runtime.setLocation('/next')).toThrow('disposed');
    expect(() => runtime.setMatches([])).toThrow('disposed');
    expect(() => runtime.back()).toThrow('disposed');
    expect(() => runtime.forward()).toThrow('disposed');
  });

  it('publishes selector subscriptions only when their selected value changes', () => {
    const runtime = createRouteRuntime({
      environment: {},
      routes: [
        { id: 'home', pattern: '/' },
        { id: 'search', pattern: '/search' },
      ],
    });
    const pathnames: string[] = [];
    const tabs: Array<string | null> = [];
    const stopPath = runtime.subscribeSelected(
      current => current.pathname,
      pathname => pathnames.push(pathname),
    );
    const stopTab = runtime.subscribeSelected(
      current => current.query.get('tab'),
      tab => tabs.push(tab),
    );

    runtime.navigate('/search', { query: { tab: 'one', page: 1 } });
    runtime.navigate('/search', { query: { tab: 'one', page: 2 } });
    runtime.navigate('/search', { query: { tab: 'two', page: 2 } });

    expect(pathnames).toEqual(['/', '/search']);
    expect(tabs).toEqual([null, 'one', 'two']);
    stopPath();
    stopTab();
    runtime.dispose();
  });

  it('navigates relative to the active route or an explicit route base', () => {
    const runtime = createRouteRuntime({ environment: {} });
    runtime.setLocation('/projects/one?tab=overview');

    runtime.navigateRelative('details/:detailId', {
      params: { detailId: 'activity log' },
      query: { page: 2 },
    });
    expect(runtime.route.pathname).toBe('/projects/one/details/activity%20log');
    expect(runtime.route.search).toBe('?page=2');

    runtime.navigateRelative('../two', { from: '/projects/one' });
    expect(runtime.route.pathname).toBe('/projects/two');
    runtime.navigateRelative('?tab=members');
    expect(runtime.route.pathname).toBe('/projects/two');
    expect(runtime.route.search).toBe('?tab=members');
    runtime.dispose();
  });

  it('keeps application paths independent from a deployment base path', () => {
    const history = createMemoryRouteHistory({
      initialEntries: ['/app/projects/one'],
    });
    const runtime = createRouteRuntime({
      routeHistory: history,
      basePath: '/app',
      routes: [
        { id: 'project', pattern: '/projects/:projectId' },
        { id: 'settings', pattern: '/settings' },
      ],
    });

    expect(runtime.route.pathname).toBe('/projects/one');
    expect(runtime.route.params).toEqual({ projectId: 'one' });
    runtime.navigate('/settings', { query: { tab: 'account' } });
    expect(runtime.route.pathname).toBe('/settings');
    expect(new URL(history.location.href).pathname).toBe('/app/settings');
    expect(new URL(history.location.href).search).toBe('?tab=account');
    expect(() => runtime.setLocation('/outside')).toThrow('outside router basePath');
    runtime.dispose();
    history.destroy();
  });

  it('blocks navigation before mutating location and publishes its lifecycle', () => {
    const runtime = createRouteRuntime({ environment: {} });
    const phases: string[] = [];
    runtime.subscribeNavigation(event => phases.push(event.phase));
    const unblock = runtime.blockNavigation(navigation =>
      navigation.to.pathname === '/protected' ? false : true);

    const blocked = runtime.navigate('/protected');
    expect(blocked.status).toBe('blocked');
    expect(runtime.route.pathname).toBe('/');
    expect(phases).toEqual(['start', 'blocked']);

    unblock();
    const completed = runtime.navigate('/protected');
    expect(completed.status).toBe('completed');
    expect(runtime.route.pathname).toBe('/protected');
    expect(phases).toEqual(['start', 'blocked', 'start', 'complete']);
    runtime.dispose();
  });

  it('redirects synchronously before committing a single history destination', () => {
    const runtime = createRouteRuntime({ environment: {} });
    const phases: string[] = [];
    runtime.subscribeNavigation(event => phases.push(event.phase));
    runtime.blockNavigation(navigation => {
      if (navigation.to.pathname === '/private') {
        return redirectRoute('/login', {
          replace: true,
          state: { returnTo: '/private' },
        });
      }
    });

    const result = runtime.navigate('/private');
    expect(result).toMatchObject({ status: 'completed', redirects: 1 });
    expect(runtime.route.pathname).toBe('/login');
    expect(runtime.route.navigationType).toBe('replace');
    expect(runtime.route.state).toEqual({ returnTo: '/private' });
    expect(phases).toEqual(['start', 'redirect', 'complete']);
    runtime.dispose();
  });

  it('resolves a relative redirect against the destination, keeping its query for a hash', () => {
    const runtime = createRouteRuntime({ environment: {} });
    runtime.blockNavigation(navigation => {
      if (navigation.to.pathname === '/docs' && navigation.to.hash === '') return redirectRoute('#intro');
      if (navigation.to.pathname === '/docs/old') return redirectRoute('../new');
    });

    runtime.navigate('/docs', { query: { v: '2' } });
    expect(`${runtime.route.pathname}${runtime.route.search}${runtime.route.hash}`).toBe('/docs?v=2#intro');
    runtime.navigate('/docs/old', { query: { v: '2' } });
    expect(`${runtime.route.pathname}${runtime.route.search}`).toBe('/docs/new');
    runtime.dispose();
  });

  it('guards memory-history traversal before changing the active entry', () => {
    const history = createMemoryRouteHistory({
      initialEntries: ['/first', '/second'],
    });
    const runtime = createRouteRuntime({ routeHistory: history });
    const unblock = runtime.blockNavigation(navigation =>
      navigation.type === 'pop' ? false : true);

    expect(runtime.back()?.status).toBe('blocked');
    expect(runtime.route.pathname).toBe('/second');
    expect(history.location.index).toBe(1);

    unblock();
    expect(runtime.back()?.status).toBe('completed');
    expect(runtime.route.pathname).toBe('/first');
    expect(history.location.index).toBe(0);
    runtime.dispose();
    history.destroy();
  });

  it('prepares memory-history traversal before changing its active entry', async () => {
    let release!: () => void;
    registerRoutedPreparation({
      id: 'history-route-data',
      server: false,
      prepare: () => new Promise<void>(resolve => { release = resolve; }),
    });
    const history = createMemoryRouteHistory({
      initialEntries: ['/prepared-history', '/current'],
    });
    const runtime = createRouteRuntime({
      routeHistory: history,
      routes: [
        {
          id: 'prepared-history',
          pattern: '/prepared-history',
          metadata: { preparations: ['history-route-data'] },
        },
        { id: 'current', pattern: '/current' },
      ],
    });

    const result = runtime.back();
    expect(result?.status).toBe('preparing');
    expect(history.location.index).toBe(1);
    expect(runtime.route.pathname).toBe('/current');
    await waitFor(() => expect(release).toBeTypeOf('function'));
    release();
    if (result?.status !== 'preparing') throw new Error('expected preparation');
    await result.finished;
    expect(history.location.index).toBe(0);
    expect(runtime.route.pathname).toBe('/prepared-history');
    runtime.dispose();
    history.destroy();
  });

  it('rejects async blockers and router mutation from inside blockers', () => {
    const asyncRuntime = createRouteRuntime({ environment: {} });
    asyncRuntime.blockNavigation((() => Promise.resolve(true)) as any);
    expect(() => asyncRuntime.navigate('/next')).toThrow('must be synchronous');
    expect(asyncRuntime.route.pathname).toBe('/');
    asyncRuntime.dispose();

    const mutatingRuntime = createRouteRuntime({ environment: {} });
    mutatingRuntime.blockNavigation(() => {
      mutatingRuntime.navigate('/nested');
      return true;
    });
    expect(() => mutatingRuntime.navigate('/next')).toThrow('must not mutate');
    expect(mutatingRuntime.route.pathname).toBe('/');
    mutatingRuntime.dispose();
  });

  it('replaces a structural resolver atomically for compiler HMR', () => {
    const runtime = createRouteRuntime({ environment: {} });
    const uninstallFirst = runtime.replaceResolver(location => [{
      id: 'first',
      pattern: '/first',
      pathname: location.pathname,
      params: {},
    }]);
    expect(runtime.route.matched?.id).toBe('first');

    const uninstallSecond = runtime.replaceResolver(location => [{
      id: 'second',
      pattern: '/second',
      pathname: location.pathname,
      params: {},
    }]);
    expect(runtime.route.matched?.id).toBe('second');

    uninstallFirst();
    expect(runtime.route.matched?.id).toBe('second');
    uninstallSecond();
    expect(runtime.route.matches).toEqual([]);
    runtime.dispose();
  });

  it('keeps a newer installation of the same resolver when the old handle is released', () => {
    const runtime = createRouteRuntime({ environment: {} });
    const resolver = (location: { pathname: string }) => [{
      id: 'same', pattern: '/', pathname: location.pathname, params: {},
    }];
    try {
      const first = runtime.installResolver(resolver);
      const second = runtime.replaceResolver(resolver);
      first();
      expect(runtime.route.matched?.id).toBe('same');
      runtime.setLocation('/next');
      expect(runtime.route.matched?.pathname).toBe('/next');
      second();
      expect(runtime.route.matches).toEqual([]);
    } finally { runtime.dispose(); }
  });

  it('retains the current resolver handle after a replacement fails validation', () => {
    const runtime = createRouteRuntime({ environment: {} });
    try {
      const release = runtime.installResolver(location => [{
        id: 'current', pattern: '/', pathname: location.pathname, params: {},
      }]);
      expect(() => runtime.replaceResolver(() => [{
        id: 'bad', pattern: '/:id/:id', pathname: '/', params: {},
      }])).toThrow('Duplicate route parameter');
      expect(runtime.route.matched?.id).toBe('current');
      release();
      expect(runtime.route.matches).toEqual([]);
    } finally { runtime.dispose(); }
  });

  it('preserves a resolver replaced during its installation notification', () => {
    const runtime = createRouteRuntime({ environment: {} });
    let id = 'first';
    const resolver = (location: { pathname: string }) => [{
      id, pattern: '/', pathname: location.pathname, params: {},
    }];
    let releaseLatest: (() => void) | undefined;
    const unsubscribe = runtime.subscribe(snapshot => {
      if (snapshot.matched?.id === 'first') {
        id = 'second';
        releaseLatest = runtime.replaceResolver(resolver);
      }
    });
    try {
      const releaseFirst = runtime.installResolver(resolver);
      expect(runtime.route.matched?.id).toBe('second');
      releaseFirst();
      expect(runtime.route.matched?.id).toBe('second');
      releaseLatest!();
      expect(runtime.route.matches).toEqual([]);
    } finally { unsubscribe(); runtime.dispose(); }
  });
});
