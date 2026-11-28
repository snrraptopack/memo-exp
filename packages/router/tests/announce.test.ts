/**
 * After a client navigation a screen reader hears the new page's title (FINALIZE N5): the router
 * writes it into a visually hidden live region once the page has rendered.
 */
import { waitFor } from '../../../test-support/helpers';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createRouteRuntime } from '../src/internal';
import type { RouteEnvironment } from '../src/route-environment';

function browserEnvironment(): RouteEnvironment {
  return {
    location: window.location,
    history: window.history,
    addEventListener: (type, listener) => window.addEventListener(type, listener),
    removeEventListener: (type, listener) => window.removeEventListener(type, listener),
  };
}

const region = () => document.querySelector<HTMLElement>('[data-aw-announcer]');

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  document.title = 'Home';
});

afterEach(() => {
  region()?.remove();
});

describe('page announcements', () => {
  it('says the new page title after a navigation, in a live region', async () => {
    const runtime = createRouteRuntime({ environment: browserEnvironment() });
    const disconnect = runtime.connect();
    try {
      // The first page is announced by the browser itself.
      expect(region()).toBeNull();
      runtime.navigate('/about');
      document.title = 'About us';
      await waitFor(() => expect(region()?.textContent).toBe('About us'));
      const live = region()!;
      expect(live.getAttribute('aria-live')).toBe('assertive');
      expect(live.getAttribute('aria-atomic')).toBe('true');
      // Visually hidden, but not hidden from assistive technology.
      expect(live.getAttribute('style')).toContain('clip');
      expect(live.hasAttribute('aria-hidden')).toBe(false);
    } finally {
      disconnect();
      runtime.dispose();
    }
  });

  it('says it again for a page with the same title', async () => {
    const runtime = createRouteRuntime({ environment: browserEnvironment() });
    const disconnect = runtime.connect();
    try {
      runtime.navigate('/one');
      await waitFor(() => expect(region()?.textContent).toBe('Home'));
      runtime.navigate('/two');
      // Emptied at once, so the screen reader hears the same text again.
      expect(region()?.textContent).toBe('');
      await waitFor(() => expect(region()?.textContent).toBe('Home'));
    } finally {
      disconnect();
      runtime.dispose();
    }
  });

  it('says nothing for a change of query or hash on the same page', async () => {
    const runtime = createRouteRuntime({ environment: browserEnvironment() });
    const disconnect = runtime.connect();
    try {
      runtime.navigate('/', { query: { tab: '2' } });
      runtime.navigate('/', { query: { tab: '2' }, hash: 'reviews' });
      expect(window.location.search).toBe('?tab=2');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(region()).toBeNull();
    } finally {
      disconnect();
      runtime.dispose();
    }
  });

  it('uses the page heading when the page has no title', async () => {
    const runtime = createRouteRuntime({ environment: browserEnvironment() });
    const disconnect = runtime.connect();
    const heading = document.createElement('h1');
    try {
      document.title = '';
      heading.textContent = 'Orders';
      document.body.append(heading);
      runtime.navigate('/orders');
      await waitFor(() => expect(region()?.textContent).toBe('Orders'));
    } finally {
      heading.remove();
      disconnect();
      runtime.dispose();
    }
  });

  it('says nothing from a runtime that is not connected to the page', async () => {
    const runtime = createRouteRuntime({ environment: browserEnvironment() });
    try {
      runtime.navigate('/elsewhere');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(region()).toBeNull();
    } finally {
      runtime.dispose();
    }
  });

  it('removes its live region when the runtime is disposed', async () => {
    const runtime = createRouteRuntime({ environment: browserEnvironment() });
    const disconnect = runtime.connect();
    runtime.navigate('/gone');
    await waitFor(() => expect(region()).not.toBeNull());
    disconnect();
    runtime.dispose();
    expect(region()).toBeNull();
  });
});
