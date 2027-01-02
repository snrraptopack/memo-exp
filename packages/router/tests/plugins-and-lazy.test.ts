/**
 * Opt-in router plugins (`@auwla/router/plugins`) and lazy navigation-engine loading
 * (`runtime.ts` -> `navigation-engine.ts` + browser-specific host + `scroll.ts` + `announce.ts`).
 */
import { describe, expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { createRouteRuntime as createCoreRouteRuntime } from '../src/runtime';
import { createRouteRuntime } from '../src';
import { findRouteControlContext } from '../src/control-context';
import {
  disableScrollRestoration,
  enableHistoryHost,
  enableNavigationEngine,
  enableNavigationHost,
  enablePageAnnouncer,
  enableScrollRestoration,
} from '../src/plugins';
import type { NavigationController, NavigationEventLike } from '../src/route-environment';
import type { ScrollCoordinator } from '../src/scroll';
import { waitFor } from '../../../test-support/helpers';

describe('router plugins and lazy navigation engine', () => {
  it('intercepts a tick-0 link click on a lean core runtime and lazy-loads the navigation engine', async () => {
    const win = new Window({ url: 'https://app.test/' });
    const runtime = createCoreRouteRuntime({ environment: win as unknown as import('../src').RouteEnvironment });
    const disconnect = runtime.connect();
    try {
      const link = win.document.createElement('a');
      link.setAttribute('href', '/about');
      win.document.body.appendChild(link);

      // Click synchronously on tick 0, before `import('./navigation-engine')` resolves.
      link.click();

      await waitFor(() => {
        expect(runtime.route.pathname).toBe('/about');
      });
      expect(win.location.pathname).toBe('/about');
    } finally {
      disconnect();
      runtime.dispose();
      await win.happyDOM.close();
    }
  });

  it('asks for no more files before it takes navigations over when the program already has the engine', async () => {
    const listened: string[] = [];
    const runtime = createCoreRouteRuntime({
      environment: {
        location: new URL('https://app.test/') as unknown as Location,
        navigation: {
          currentEntry: { key: 'entry-0' },
          addEventListener(type) { listened.push(type); },
          removeEventListener() {},
          navigate() {},
          back() {},
          forward() {},
        },
      },
      scroll: false,
    });
    const disconnect = runtime.connect();
    try {
      // A file of its own would take a turn of the event loop at least; these are only promise jobs.
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(listened).toEqual(['navigate']);
    } finally {
      disconnect();
      runtime.dispose();
    }
  });

  it('respects scroll: false and browserHost: false on createRouteRuntime', async () => {
    const win = new Window({ url: 'https://app.test/' });
    const mockHistory = {
      state: null as unknown,
      scrollRestoration: 'auto' as ScrollRestoration,
      pushState(state: unknown, _title: string, url?: string | URL | null) {
        this.state = state;
        if (url) win.location.href = String(url);
      },
      replaceState(state: unknown, _title: string, url?: string | URL | null) {
        this.state = state;
        if (url) win.location.href = String(url);
      },
      go() {},
      back() {},
      forward() {},
    };
    const runtime = createRouteRuntime({
      environment: {
        location: win.location as unknown as Location,
        history: mockHistory as unknown as History,
        addEventListener: win.addEventListener.bind(win) as unknown as (type: 'popstate' | 'hashchange' | 'click', listener: EventListener) => void,
        removeEventListener: win.removeEventListener.bind(win) as unknown as (type: 'popstate' | 'hashchange' | 'click', listener: EventListener) => void,
      },
      scroll: false,
      browserHost: false,
    });
    const disconnect = runtime.connect();
    try {
      // With scroll: false, scrollRestoration is left alone.
      expect(mockHistory.scrollRestoration).toBe('auto');
      // Programmatic navigate still updates location synchronously.
      const res = runtime.navigate('/docs');
      expect(res.status).toBe('completed');
      expect(runtime.route.pathname).toBe('/docs');
    } finally {
      disconnect();
      runtime.dispose();
      await win.happyDOM.close();
    }
  });

  it('allows explicit synchronous plugin installation on a core runtime', async () => {
    const win = new Window({ url: 'https://app.test/' });
    const runtime = createCoreRouteRuntime({ environment: win as unknown as import('../src').RouteEnvironment });
    enableNavigationEngine(runtime);
    enableHistoryHost(runtime);
    enableScrollRestoration(runtime);
    enablePageAnnouncer(runtime);
    const disconnect = runtime.connect();
    try {
      const link = win.document.createElement('a');
      link.setAttribute('href', '/pricing');
      win.document.body.appendChild(link);
      link.click();
      // Synchronous navigation because history host + engine were installed upfront.
      expect(runtime.route.pathname).toBe('/pricing');
      disableScrollRestoration(runtime);
    } finally {
      disconnect();
      runtime.dispose();
      await win.happyDOM.close();
    }
  });

  it('never leaves an unguarded click gap between early interception and lazy browser host registration', async () => {
    const win = new Window({ url: 'https://app.test/' });
    const events: string[] = [];
    let activeClickListeners = 0;
    let droppedToZeroBeforeHostReady = false;
    const origAdd = win.addEventListener.bind(win);
    const origRemove = win.removeEventListener.bind(win);
    const env = {
      location: win.location as unknown as Location,
      history: win.history as unknown as History,
      addEventListener(type: 'popstate' | 'hashchange' | 'click', listener: EventListener) {
        events.push(`add:${type}`);
        if (type === 'click') activeClickListeners++;
        origAdd(type, listener as never);
      },
      removeEventListener(type: 'popstate' | 'hashchange' | 'click', listener: EventListener) {
        events.push(`remove:${type}`);
        if (type === 'click') {
          activeClickListeners--;
          if (activeClickListeners === 0) droppedToZeroBeforeHostReady = true;
        }
        origRemove(type, listener as never);
      },
    };
    const runtime = createCoreRouteRuntime({ environment: env });
    const disconnect = runtime.connect();
    try {
      await waitFor(() => {
        // Wait until the permanent host has registered its click listener and released the early one.
        expect(events.filter(e => e === 'add:click').length).toBeGreaterThanOrEqual(2);
        expect(events).toContain('remove:click');
      });
      // Early click listener must stay active until after the permanent host registers its own click listener.
      expect(droppedToZeroBeforeHostReady).toBe(false);
      expect(activeClickListeners).toBe(1);
      const firstRemoveIdx = events.indexOf('remove:click');
      const secondAddIdx = events.indexOf('add:click', events.indexOf('add:click') + 1);
      expect(secondAddIdx).toBeLessThan(firstRemoveIdx);
    } finally {
      disconnect();
      runtime.dispose();
      await win.happyDOM.close();
    }
  });

  it('routes HistoryHost scroll capture to a scroll coordinator installed after host creation', async () => {
    const win = new Window({ url: 'https://app.test/' });
    const capturedKeys: Array<string | null | undefined> = [];
    const runtime = createCoreRouteRuntime({
      environment: win as unknown as import('../src').RouteEnvironment,
      scroll: false,
    });
    // Install and connect the HistoryHost while scroll is still NOOP_SCROLL_COORDINATOR.
    enableHistoryHost(runtime);
    const disconnect = runtime.connect();
    try {
      const spyCoordinator: ScrollCoordinator = {
        capture(key) { capturedKeys.push(key); },
        restore() {},
        retarget() {},
        beforeTransitionCapture() {},
        cancel() {},
        connect: () => () => {},
        dispose() {},
      };
      findRouteControlContext(runtime)?.installScrollCoordinator?.(() => spyCoordinator);

      // Simulate browser back/forward traversal handled by HistoryHost.onPopState.
      win.history.pushState(null, '', 'https://app.test/next');
      win.dispatchEvent(new win.Event('popstate'));

      expect(runtime.route.pathname).toBe('/next');
      expect(capturedKeys.length).toBeGreaterThan(0);
    } finally {
      disconnect();
      runtime.dispose();
      await win.happyDOM.close();
    }
  });

  it('routes NavigationHost scroll capture and retarget to a scroll coordinator installed after host creation', async () => {
    const capturedKeys: Array<string | null | undefined> = [];
    const retargetedKeys: string[] = [];
    const listeners = new Map<string, Set<EventListener>>();
    const currentEntry = { key: 'entry-0' };
    const navigation: NavigationController = {
      currentEntry,
      addEventListener(type, listener) {
        let set = listeners.get(type);
        if (!set) listeners.set(type, set = new Set());
        set.add(listener);
      },
      removeEventListener(type, listener) {
        listeners.get(type)?.delete(listener);
      },
      navigate() {},
      back() {},
      forward() {},
    };
    const runtime = createCoreRouteRuntime({
      environment: {
        location: new URL('https://app.test/') as unknown as Location,
        navigation,
      },
      scroll: false,
    });
    // Install and connect NavigationHost while scroll is still NOOP_SCROLL_COORDINATOR.
    enableNavigationHost(runtime);
    const disconnect = runtime.connect();
    try {
      const spyCoordinator: ScrollCoordinator = {
        capture(key) { capturedKeys.push(key); },
        restore() {},
        retarget(key) { retargetedKeys.push(key); },
        beforeTransitionCapture() {},
        cancel() {},
        connect: () => () => {},
        dispose() {},
      };
      findRouteControlContext(runtime)?.installScrollCoordinator?.(() => spyCoordinator);

      let interceptHandler: (() => Promise<void> | void) | undefined;
      const navEvent = Object.assign(new Event('navigate'), {
        canIntercept: true,
        hashChange: false,
        navigationType: 'push' as const,
        destination: {
          url: 'https://app.test/articles',
          key: '',
          getState: () => null,
        },
        downloadRequest: null,
        formData: null,
        intercept(options?: { readonly handler?: () => Promise<void> | void }) {
          interceptHandler = options?.handler;
        },
      }) as NavigationEventLike;
      for (const listener of listeners.get('navigate') ?? []) {
        listener(navEvent as unknown as Event);
      }
      // Browser commits the new entry key before invoking the intercept handler.
      currentEntry.key = 'entry-1';
      await interceptHandler?.();

      expect(runtime.route.pathname).toBe('/articles');
      expect(capturedKeys).toEqual(['entry-0']);
      expect(retargetedKeys).toEqual(['entry-0', 'entry-1']);
    } finally {
      disconnect();
      runtime.dispose();
    }
  });
});
