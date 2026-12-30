/**
 * `reloadData()` from `@auwla/data` reaches the router (FINALIZE G1.23): the page shown prepares its
 * `$routed` data again and every route region is built anew at the same URL, so a layout that stayed
 * on screen shows the person signed in now, not the one before. A navigation afterwards keeps an
 * unchanged layout as usual.
 */
import { describe, expect, it } from 'bun:test';
import { noteRenderReadiness } from '@auwla/runtime/testing';
import { enableGeneralNavigation } from '../src/general-navigation';
import { createRouteRuntime, prepareInitialRoutedRuntime, registerRoutedPreparation } from '../src/internal';
import { createRouteManifest } from '../src/manifest';
import { createPreparedRouteMatcher } from '../src/prepared-matcher';
import { readRoutedPreparation } from '../src/preparation';
import { routeRegionIdentity } from '../src/region-identity';
import { createRouteRuntime as createLeanRouteRuntime, type CoreRouteRuntime } from '../src/runtime';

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

    it('waits for nothing of the page it was built in place of', async () => {
      const runtime = runtimeAt('/');
      try {
        // A part of the first page never comes, as with a request that hangs.
        let pages = 0;
        runtime.subscribeSelected(route => route.matches, () => {
          if (++pages === 2) noteRenderReadiness(new Promise(() => {}));
        });
        const first = runtime.navigate('/other');
        await new Promise(resolve => setTimeout(resolve, 5));
        expect(runtime.route.pathname).toBe('/other');
        void settle(first).catch(() => {});
        runtime.reloadPage();
        const again = settle(runtime.navigate('/other', { replace: true })) as Promise<{ status: string }>;
        const late = new Promise<{ status: string }>(resolve => setTimeout(resolve, 200, { status: 'still waiting' }));
        expect((await Promise.race([again, late])).status).toBe('completed');
      } finally {
        runtime.dispose();
      }
    });
  });

  // A compiled app loads the code that navigates once its first page shows (`navigation-engine.ts`).
  describe('while the code that navigates is on its way', () => {
    /** Ana's page at `/admin`, as a compiled app starts on it, with Ben signed in since. */
    async function signedInAgain(use: (runtime: CoreRouteRuntime, shell: () => string | null) => Promise<void>) {
      server.who = 'ana';
      const runtime = createLeanRouteRuntime(
        { environment: { location: { href: 'https://app.test/admin' } as Location }, routes },
        definitions => createRouteManifest(definitions).resolve,
      );
      try {
        await prepareInitialRoutedRuntime(runtime);
        expect(readRoutedPreparation(runtime, 'reload-shell')).toEqual({ name: 'ana' });
        server.who = 'ben';
        await use(runtime, () => routeRegionIdentity(runtime.route, 'shell'));
        expect(readRoutedPreparation(runtime, 'reload-shell')).toEqual({ name: 'ben' });
      } finally {
        runtime.dispose();
      }
    }

    it('waits for it, and builds the page anew', async () => {
      await signedInAgain(async (runtime, shell) => {
        const before = shell();
        expect((await settle(runtime.reloadPage()) as { status: string }).status).toBe('completed');
        expect(shell()).not.toBe(before);
      });
    });

    it('leaves it to a navigation right after it', async () => {
      await signedInAgain(async (runtime, shell) => {
        const before = shell();
        const reloaded = settle(runtime.reloadPage());
        const gone = settle(enableGeneralNavigation(runtime).navigate('/'));
        expect((await gone as { status: string }).status).toBe('completed');
        await expect(reloaded).rejects.toThrow('superseded');
        expect(runtime.route.pathname).toBe('/');
        expect(shell()).not.toBe(before);
      });
    });

    it('prepares the page again when the router connects meanwhile', async () => {
      await signedInAgain(async (runtime, shell) => {
        const before = shell();
        const calls = shellCalls;
        const disconnect = runtime.connect();
        await settle(runtime.reloadPage());
        disconnect();
        expect(shellCalls).toBe(calls + 1);
        expect(shell()).not.toBe(before);
      });
    });

    it('loads the page once for two of them in a row', async () => {
      await signedInAgain(async (runtime, shell) => {
        const before = shell();
        const calls = shellCalls;
        const first = settle(runtime.reloadPage());
        const second = settle(runtime.reloadPage());
        await expect(first).rejects.toThrow('superseded');
        expect((await second as { status: string }).status).toBe('completed');
        expect(shellCalls).toBe(calls + 1);
        expect(shell()).not.toBe(before);
      });
    });
  });

  it('builds a page anew whose table gives the same matches each time, as a compiled one does', async () => {
    const match = createPreparedRouteMatcher([{ id: 'plain', pattern: '/', fullPattern: '/', ownParamNames: [], chain: [0] }]);
    const runtime = createLeanRouteRuntime({
      environment: { location: { href: 'https://app.test/' } as Location },
      resolver: location => match(location.pathname),
    });
    try {
      const before = routeRegionIdentity(runtime.route, 'plain');
      await settle(runtime.reloadPage());
      expect(routeRegionIdentity(runtime.route, 'plain')).not.toBe(before);
    } finally {
      runtime.dispose();
    }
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
