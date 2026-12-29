/**
 * Opt-in router plugins (`@auwla/router/plugins`) and lazy navigation-engine loading
 * (`runtime.ts` -> `navigation-engine.ts` + browser-specific host + `scroll.ts` + `announce.ts`).
 */
import { describe, expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { createRouteRuntime as createCoreRouteRuntime } from '../src/runtime';
import { createRouteRuntime } from '../src';
import {
  disableScrollRestoration,
  enableHistoryHost,
  enableNavigationEngine,
  enablePageAnnouncer,
  enableScrollRestoration,
} from '../src/plugins';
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
});
