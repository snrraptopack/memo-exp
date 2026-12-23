/**
 * `reloadData()` from `@auwla/data` reaches the router (FINALIZE G1.23): the page shown prepares its
 * `$routed` data again and every route region is built anew at the same URL, so a layout that stayed
 * on screen shows the person signed in now, not the one before. A navigation afterwards keeps an
 * unchanged layout as usual.
 */
import { describe, expect, it } from 'bun:test';
import { createRouteRuntime, registerRoutedPreparation } from '../src/internal';
import { readRoutedPreparation } from '../src/preparation';
import { routeRegionIdentity } from '../src/region-identity';

const server = { who: 'ana', allowed: true };
let shellCalls = 0;
registerRoutedPreparation({ id: 'reload-shell', server: false, prepare: () => { shellCalls++; return { name: server.who }; } });
registerRoutedPreparation({
  id: 'reload-admin', server: false,
  prepare: () => server.allowed ? { secret: server.who } : new Response(null, { status: 403 }),
});

const routes = [
  { id: 'shell', pattern: '/', metadata: { preparations: ['reload-shell'] } },
  { id: 'home', parentId: 'shell', pattern: '' },
  { id: 'admin', parentId: 'shell', pattern: 'admin', metadata: { preparations: ['reload-admin'] } },
  { id: 'other', parentId: 'shell', pattern: 'other' },
  { id: 'not-found', parentId: 'shell', pattern: '*' },
];

async function settle<T extends { status: string }>(result: T): Promise<unknown> {
  return result.status === 'preparing' ? (result as unknown as { finished: Promise<unknown> }).finished : result;
}

function runtimeAt(path: string) {
  return createRouteRuntime({ environment: { location: { href: `https://app.test${path}` } as Location }, routes });
}

describe('reloading the page shown', () => {
  it('prepares its $routed data again and builds every region anew, at the same URL', async () => {
    server.who = 'ana';
    const runtime = runtimeAt('/');
    try {
      await settle(runtime.navigate('/admin'));
      expect(readRoutedPreparation(runtime, 'reload-shell')).toEqual({ name: 'ana' });
      const shell = routeRegionIdentity(runtime.route, 'shell');
      const admin = routeRegionIdentity(runtime.route, 'admin');
      let published = 0;
      const stop = runtime.subscribe(() => { published++; });

      server.who = 'ben';
      const result = runtime.reloadPage();
      // Nothing changes until the new data is ready, as in a navigation.
      expect(readRoutedPreparation(runtime, 'reload-shell')).toEqual({ name: 'ana' });
      expect(routeRegionIdentity(runtime.route, 'shell')).toBe(shell);
      await settle(result);
      stop();

      expect(runtime.route.pathname).toBe('/admin');
      expect(readRoutedPreparation(runtime, 'reload-shell')).toEqual({ name: 'ben' });
      expect(readRoutedPreparation(runtime, 'reload-admin')).toEqual({ secret: 'ben' });
      expect(routeRegionIdentity(runtime.route, 'shell')).not.toBe(shell);
      expect(routeRegionIdentity(runtime.route, 'admin')).not.toBe(admin);
      expect(published).toBeGreaterThan(0);

      // A later navigation keeps the layout, as before the reload.
      const renewed = routeRegionIdentity(runtime.route, 'shell');
      await settle(runtime.navigate('/other'));
      expect(routeRegionIdentity(runtime.route, 'shell')).toBe(renewed);
    } finally {
      runtime.dispose();
    }
  });

  it('shows what matches without a route the person signed in now may not see', async () => {
    server.who = 'ana';
    server.allowed = true;
    const runtime = runtimeAt('/');
    try {
      await settle(runtime.navigate('/admin'));
      server.allowed = false;
      await settle(runtime.reloadPage());
      expect(runtime.route.pathname).toBe('/admin');
      expect(runtime.route.matched?.id).toBe('not-found');
    } finally {
      server.allowed = true;
      runtime.dispose();
    }
  });

  // `reloadData(); navigate(…)`, as after signing in or out: the navigation takes the reload's place.
  describe('with a navigation right after it', () => {
    /** Ben signs in where Ana was, and the app goes to `path`. What the shell shows, and whether it was built anew. */
    async function reloadAndGo(path: string, options: { readonly replace?: boolean; readonly hash?: string } = {}) {
      server.who = 'ana';
      const runtime = runtimeAt('/');
      try {
        await settle(runtime.navigate('/admin'));
        const shell = routeRegionIdentity(runtime.route, 'shell');
        server.who = 'ben';
        runtime.reloadPage();
        await settle(runtime.navigate(path, options));
        const renewed = routeRegionIdentity(runtime.route, 'shell');
        const shown = {
          pathname: runtime.route.pathname,
          shell: readRoutedPreparation(runtime, 'reload-shell'),
          isNew: renewed !== shell,
        };
        // Once is enough: the navigation after that keeps the layout again.
        await settle(runtime.navigate('/other'));
        expect(routeRegionIdentity(runtime.route, 'shell')).toBe(renewed);
        return shown;
      } finally {
        runtime.dispose();
      }
    }

    it('builds the page shown anew when it goes there again', async () => {
      expect(await reloadAndGo('/admin', { replace: true })).toEqual({ pathname: '/admin', shell: { name: 'ben' }, isNew: true });
    });

    it('builds a layout anew that stays on screen', async () => {
      expect(await reloadAndGo('/')).toEqual({ pathname: '/', shell: { name: 'ben' }, isNew: true });
    });

    it('prepares the page again for a part of it too', async () => {
      expect(await reloadAndGo('/admin', { hash: 'orders' })).toEqual({ pathname: '/admin', shell: { name: 'ben' }, isNew: true });
    });

    it('still builds it anew when another navigation overtakes that one', async () => {
      server.who = 'ana';
      const runtime = runtimeAt('/');
      try {
        await settle(runtime.navigate('/other'));
        const shell = routeRegionIdentity(runtime.route, 'shell');
        runtime.reloadPage();
        const overtaken = runtime.navigate('/admin');
        const latest = runtime.navigate('/other');
        await settle(overtaken).catch(() => {});
        await settle(latest);
        expect(routeRegionIdentity(runtime.route, 'shell')).not.toBe(shell);
      } finally {
        runtime.dispose();
      }
    });
  });

  it('builds a page without $routed anew too', async () => {
    const runtime = createRouteRuntime({
      environment: { location: { href: 'https://app.test/' } as Location },
      routes: [{ id: 'plain', pattern: '/' }],
    });
    try {
      const before = routeRegionIdentity(runtime.route, 'plain');
      const calls = shellCalls;
      expect((await settle(runtime.reloadPage()) as { status: string }).status).toBe('completed');
      expect(routeRegionIdentity(runtime.route, 'plain')).not.toBe(before);
      expect(shellCalls).toBe(calls);
    } finally {
      runtime.dispose();
    }
  });
});
