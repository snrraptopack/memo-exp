import { stubGlobal, unstubAllGlobals, waitFor } from '../../../test-support/helpers';
import { afterEach, describe, expect, it, vi } from 'bun:test';
import { createRouteRuntime, readRouteComponent, registerRouteComponent } from '../src/internal';
import { readRouteModuleState, subscribeRouteModuleState } from '../src/route-modules';

describe('route module resource', () => {
  it('notifies a ready resource when HMR replaces its component factory', () => {
    const key = './ModuleResourceHot.tsx#Hot';
    const updates: string[] = [];
    const unsubscribe = subscribeRouteModuleState(key, state => updates.push(state.status));
    try {
      const first = () => 'first';
      const second = () => 'second';
      registerRouteComponent(key, first);
      registerRouteComponent(key, second);
      expect(readRouteComponent(key)).toBe(second);
      expect(updates).toEqual(['ready', 'ready']);
    } finally {
      unsubscribe();
    }
  });

  it('publishes loading and ready only after the module finishes evaluating', async () => {
    const key = './ModuleResourceReady.tsx#Ready';
    let release!: () => void;
    const loading = new Promise<void>(resolve => { release = resolve; });
    const phases: string[] = [];
    const unsubscribe = subscribeRouteModuleState(key, state => phases.push(state.status));
    const runtime = createRouteRuntime({
      environment: {},
      routes: [{ id: 'ready', pattern: '/ready', metadata: {
        componentKey: key,
        moduleLoader: async () => {
          registerRouteComponent(key, () => null);
          await loading;
        },
      } }],
    });
    try {
      expect(readRouteModuleState(key).status).toBe('idle');
      const result = runtime.navigate('/ready');
      if (result.status !== 'preparing') throw new Error('Expected preparation');
      await waitFor(() => expect(readRouteModuleState(key).status).toBe('loading'));
      expect(phases).toEqual(['loading']);
      release();
      await result.finished;
      expect(readRouteModuleState(key)).toMatchObject({ status: 'ready', error: null });
      expect(phases).toEqual(['loading', 'ready']);
    } finally {
      unsubscribe();
      runtime.dispose();
    }
  });

  it('deduplicates a shared import without treating early registration as ready', async () => {
    const key = './ModuleResourceShared.tsx#Shared';
    let release!: () => void;
    const loading = new Promise<void>(resolve => { release = resolve; });
    const loader = vi.fn(async () => {
      registerRouteComponent(key, () => null);
      await loading;
    });
    const create = () => createRouteRuntime({
      environment: {},
      routes: [{ id: 'shared', pattern: '/shared', metadata: {
        componentKey: key,
        moduleLoader: loader,
      } }],
    });
    const firstRuntime = create();
    const secondRuntime = create();
    try {
      const first = firstRuntime.navigate('/shared');
      if (first.status !== 'preparing') throw new Error('Expected preparation');
      await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
      const second = secondRuntime.navigate('/shared');
      if (second.status !== 'preparing') throw new Error('Expected preparation');
      expect(secondRuntime.route.pathname).toBe('/');
      release();
      await Promise.all([first.finished, second.finished]);
      expect(loader).toHaveBeenCalledTimes(1);
      expect(firstRuntime.route.pathname).toBe('/shared');
      expect(secondRuntime.route.pathname).toBe('/shared');
    } finally {
      firstRuntime.dispose();
      secondRuntime.dispose();
    }
  });

  it('loads again for another table whose loader names the same key', async () => {
    // Two builds of one app in the same page, or an app evaluated again: the key is the same
    // module path, but each table's loader imports its own module.
    const key = './ModuleResourceRebuilt.tsx#Page';
    const first = () => 'first';
    const second = () => 'second';
    const table = (component: () => string) => [{ id: 'page', pattern: '/page', metadata: {
      componentKey: key,
      moduleLoader: async () => { registerRouteComponent(key, component); },
    } }];
    const firstRuntime = createRouteRuntime({ environment: {}, routes: table(first) });
    const secondRuntime = createRouteRuntime({ environment: {}, routes: table(second) });
    try {
      const opened = firstRuntime.navigate('/page');
      if (opened.status === 'preparing') await opened.finished;
      expect(readRouteComponent(key)).toBe(first);

      const reopened = secondRuntime.navigate('/page');
      if (reopened.status !== 'preparing') throw new Error('Expected the second table to load its module');
      // The page on screen keeps reading its component while the other loads.
      expect(readRouteComponent(key)).toBe(first);
      await reopened.finished;
      expect(readRouteComponent(key)).toBe(second);
    } finally {
      firstRuntime.dispose();
      secondRuntime.dispose();
    }
  });

  it('stores a chunk error and retries on the next navigation', async () => {
    const key = './ModuleResourceRetry.tsx#Retry';
    const failure = new Error('chunk unavailable');
    let attempts = 0;
    let retry: (() => unknown) | undefined;
    const runtime = createRouteRuntime({
      environment: {},
      routes: [{ id: 'retry', pattern: '/retry', metadata: {
        componentKey: key,
        moduleLoader: async () => {
          attempts++;
          if (attempts === 1) {
            registerRouteComponent(key, () => 'partial');
            throw failure;
          }
          registerRouteComponent(key, () => null);
        },
      } }],
    });
    const unsubscribe = runtime.subscribeNavigation(event => {
      if (event.phase === 'error') retry = event.retry;
    });
    try {
      const first = runtime.navigate('/retry');
      if (first.status !== 'preparing') throw new Error('Expected preparation');
      await expect(first.finished).rejects.toBe(failure);
      expect(readRouteModuleState(key)).toMatchObject({ status: 'error', error: failure });
      expect(() => readRouteComponent(key)).toThrow('mounted before loading');
      expect(runtime.route.pathname).toBe('/');
      expect(retry).toBeTypeOf('function');

      const second = retry!() as ReturnType<typeof runtime.navigate>;
      if (second.status !== 'preparing') throw new Error('Expected retry preparation');
      await expect(second.finished).resolves.toMatchObject({ status: 'completed' });
      expect(attempts).toBe(2);
      expect(readRouteModuleState(key).status).toBe('ready');
      expect(runtime.route.pathname).toBe('/retry');
    } finally {
      unsubscribe();
      runtime.dispose();
    }
  });

  it('treats a fulfilled loader without the expected component as an error', async () => {
    const key = './ModuleResourceMissing.tsx#Missing';
    const runtime = createRouteRuntime({
      environment: {},
      routes: [{ id: 'missing', pattern: '/missing', metadata: {
        componentKey: key,
        moduleLoader: async () => {},
      } }],
    });
    try {
      const result = runtime.navigate('/missing');
      if (result.status !== 'preparing') throw new Error('Expected preparation');
      await expect(result.finished).rejects.toThrow('did not register');
      expect(readRouteModuleState(key).status).toBe('error');
      expect(runtime.route.pathname).toBe('/');
    } finally {
      runtime.dispose();
    }
  });

  it('registers the component the loader resolves to, even one with a callable `then`', async () => {
    // As the compiler writes it: `moduleLoader: () => import("./Pages.aw-Board.tsx").then((m) => [m["Board"]])`.
    // In an array, so a promise doesn't take it for one of its own and call its `then` (review
    // 2026-12-03: such a page failed to register).
    const key = './pages/Board.tsx#Board';
    const Board = Object.assign(() => 'board', { then: () => 'not a promise' });
    const module = { Board, Editor: () => 'editor' };
    const runtime = createRouteRuntime({
      environment: {},
      routes: [{ id: 'board', pattern: '/board', metadata: {
        componentKey: key,
        moduleLoader: () => Promise.resolve(module).then((m) => [m['Board']]),
      } }],
    });
    try {
      const result = runtime.navigate('/board');
      if (result.status !== 'preparing') throw new Error('Expected preparation');
      await result.finished;
      expect(readRouteComponent(key)).toBe(Board);
      expect(readRouteModuleState(key).status).toBe('ready');
    } finally {
      runtime.dispose();
    }
  });

  it('fails a route whose loader resolves to no function, without loading the page anew', async () => {
    // A `TypeError` reads as a chunk gone after a deploy (`preparation-capability.ts`): the page
    // would be loaded anew and the navigation kept waiting, instead of failing.
    const key = './pages/Board.tsx#Gone';
    const module: Record<string, unknown> = { Board: () => 'board' };
    const runtime = createRouteRuntime({
      environment: {},
      routes: [{ id: 'gone', pattern: '/gone', metadata: { componentKey: key, moduleLoader: async () => [module['Gone']] } }],
    });
    try {
      const result = runtime.navigate('/gone');
      if (result.status !== 'preparing') throw new Error('Expected preparation');
      await expect(result.finished).rejects.toThrow('is not a function export');
    } finally {
      runtime.dispose();
    }
  });

  it('asks for all the components of a route at once, and shows it when they are there', async () => {
    const asked: string[] = [];
    const releases: (() => void)[] = [];
    const load = (name: string) => ({
      componentKey: `./ModuleResourceSeveral.tsx#${name}`,
      moduleLoader: async () => {
        asked.push(name);
        await new Promise<void>((resolve) => releases.push(resolve));
        return [() => name];
      },
    });
    const runtime = createRouteRuntime({
      environment: {},
      routes: [{ id: 'inbox', pattern: '/inbox', metadata: { ...load('Inbox'), also: [load('SignIn')] } }],
    });
    try {
      const result = runtime.navigate('/inbox');
      if (result.status !== 'preparing') throw new Error('Expected preparation');
      await waitFor(() => expect(asked).toEqual(['Inbox', 'SignIn']));
      releases[0]!();
      await waitFor(() => expect(readRouteModuleState('./ModuleResourceSeveral.tsx#Inbox').status).toBe('ready'));
      expect(runtime.route.pathname).toBe('/');
      releases[1]!();
      await result.finished;
      expect(runtime.route.pathname).toBe('/inbox');
      expect(readRouteComponent('./ModuleResourceSeveral.tsx#SignIn')()).toBe('SignIn');
    } finally {
      runtime.dispose();
    }
  });

  it('leaves the page on screen its component when another route fails to load the same one', async () => {
    const key = './ModuleResourceOnScreen.tsx#Page';
    const Page = () => 'page';
    const runtime = createRouteRuntime({
      environment: {},
      routes: [
        { id: 'a', pattern: '/a', metadata: { componentKey: key, moduleLoader: async () => [Page] } },
        { id: 'b', pattern: '/b', metadata: { componentKey: key, moduleLoader: async () => { throw new Error('offline'); } } },
      ],
    });
    try {
      const shown = runtime.navigate('/a');
      if (shown.status === 'preparing') await shown.finished;
      const failed = runtime.navigate('/b');
      if (failed.status !== 'preparing') throw new Error('Expected preparation');
      await expect(failed.finished).rejects.toThrow('offline');
      expect(readRouteComponent(key)).toBe(Page);
    } finally {
      runtime.dispose();
    }
  });

  it('cancels a superseded wait while the shared chunk continues loading', async () => {
    const key = './ModuleResourceSuperseded.tsx#Slow';
    let release!: () => void;
    const loading = new Promise<void>(resolve => { release = resolve; });
    const loader = vi.fn(async () => {
      await loading;
      registerRouteComponent(key, () => null);
    });
    const runtime = createRouteRuntime({
      environment: {},
      routes: [
        { id: 'slow', pattern: '/slow', metadata: { componentKey: key, moduleLoader: loader } },
        { id: 'newer', pattern: '/newer' },
      ],
    });
    try {
      const slow = runtime.navigate('/slow');
      if (slow.status !== 'preparing') throw new Error('Expected preparation');
      const canceled = slow.finished.then(() => { throw new Error('Expected promise rejection'); }, error => error);
      await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
      expect(runtime.navigate('/newer').status).toBe('completed');
      expect(await canceled).toMatchObject({ name: 'AbortError' });
      expect(runtime.route.pathname).toBe('/newer');
      expect(readRouteModuleState(key).status).toBe('loading');

      release();
      await waitFor(() => expect(readRouteModuleState(key).status).toBe('ready'));
      const revisit = runtime.navigate('/slow');
      if (revisit.status === 'preparing') await revisit.finished;
      expect(runtime.route.pathname).toBe('/slow');
      expect(loader).toHaveBeenCalledTimes(1);
    } finally {
      runtime.dispose();
    }
  });
});

describe('a route file gone after a deploy', () => {
  const key = './ModuleResourceDeployed.tsx#Page';
  const missing = () => new TypeError('Failed to fetch dynamically imported module: /assets/Page-abc123.js');

  function browser() {
    const assigned: string[] = [];
    const storage = new Map<string, string>();
    stubGlobal('window', globalThis);
    stubGlobal('location', Object.assign(new URL('https://app.test/'), { assign: (href: string) => assigned.push(href) }));
    stubGlobal('sessionStorage', {
      getItem: (name: string) => storage.get(name) ?? null,
      setItem: (name: string, value: string) => { storage.set(name, value); },
    });
    return assigned;
  }

  const runtime = (error: () => Error) => createRouteRuntime({
    environment: {},
    routes: [{ id: 'page', pattern: '/page', metadata: { componentKey: key, moduleLoader: async () => { throw error(); } } }],
  });

  afterEach(() => unstubAllGlobals());

  it('loads the destination anew, once', async () => {
    const assigned = browser();
    const first = runtime(missing);
    const result = first.navigate('/page', { query: { tab: '2' } });
    if (result.status !== 'preparing') throw new Error('Expected preparation');
    await waitFor(() => expect(assigned).toEqual(['https://app.test/page?tab=2']));
    // The page on screen stays while the browser leaves.
    expect(first.route.pathname).toBe('/');
    first.dispose();

    // The new page fails the same way: the error stands, rather than loading forever.
    const again = runtime(missing);
    const failed = again.navigate('/page', { query: { tab: '2' } });
    if (failed.status !== 'preparing') throw new Error('Expected preparation');
    await expect(failed.finished).rejects.toThrow('Failed to fetch dynamically imported module');
    expect(assigned).toHaveLength(1);
    again.dispose();
  });

  it('leaves an error of the module itself, and a server, as they are', async () => {
    const assigned = browser();
    const broken = runtime(() => new Error('the module threw'));
    const result = broken.navigate('/page');
    if (result.status !== 'preparing') throw new Error('Expected preparation');
    await expect(result.finished).rejects.toThrow('the module threw');
    broken.dispose();
    // A server has no window. These tests run with a DOM, so it is taken away here.
    stubGlobal('window', undefined);
    const server = runtime(missing);
    const rendered = server.navigate('/page');
    if (rendered.status !== 'preparing') throw new Error('Expected preparation');
    await expect(rendered.finished).rejects.toThrow('Failed to fetch');
    server.dispose();
    expect(assigned).toEqual([]);
  });

  it('leaves the error as it is in a native app, whose files do not change', async () => {
    const assigned = browser();
    // It has a window, without a history.
    stubGlobal('window', { location: globalThis.location });
    const app = runtime(missing);
    const result = app.navigate('/page');
    if (result.status !== 'preparing') throw new Error('Expected preparation');
    await expect(result.finished).rejects.toThrow('Failed to fetch');
    app.dispose();
    expect(assigned).toEqual([]);
  });
});
