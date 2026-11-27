/**
 * A `$routed` that returns an error response, `error({ message }, { status: 404 })`: its route can't
 * show, so what matches without it shows instead, usually a catch-all (FINALIZE D7). Until
 * 2026-11-27 the response was taken as the page's data.
 */
import { describe, expect, it } from 'bun:test';
import {
  createRouteRuntime,
  prepareInitialRoutedRuntime,
  registerRoutedPreparation,
  restoreRoutedPreparationState,
  serializeRoutedPreparationState,
} from '../src/internal';

const missing = () => new Response(JSON.stringify({ message: 'No such story' }), {
  status: 404, headers: { 'content-type': 'application/json' },
});

let storyCalls = 0;
registerRoutedPreparation({
  id: 'errors-story', server: false,
  prepare: ({ params }) => {
    storyCalls++;
    return params.id === 'missing' ? missing() : { title: `Story ${params.id}` };
  },
});
registerRoutedPreparation({ id: 'errors-shop', server: false, prepare: () => new Response(null, { status: 403 }) });
registerRoutedPreparation({ id: 'errors-item', server: false, prepare: () => ({ name: 'never prepared' }) });
registerRoutedPreparation({ id: 'errors-not-found', server: false, prepare: () => ({ shown: true }) });

const routes = [
  { id: 'root', pattern: '/' },
  { id: 'story', parentId: 'root', pattern: 'stories/:id', metadata: { preparations: ['errors-story'] } },
  { id: 'shop', parentId: 'root', pattern: 'shop', metadata: { preparations: ['errors-shop'] } },
  { id: 'item', parentId: 'shop', pattern: ':id', metadata: { preparations: ['errors-item'] } },
  { id: 'not-found', parentId: 'root', pattern: '*', metadata: { preparations: ['errors-not-found'] } },
];

function runtimeAt(path = '/') {
  return createRouteRuntime({ environment: { location: { href: `https://app.test${path}` } as Location }, routes });
}

async function navigate(runtime: ReturnType<typeof runtimeAt>, path: string, hash?: string) {
  const result = runtime.navigate(path, hash === undefined ? {} : { hash });
  return result.status === 'preparing' ? result.finished : result;
}

describe('a $routed that returns an error response', () => {
  it('shows the catch-all at that URL instead of taking the response as data', async () => {
    const runtime = runtimeAt();
    try {
      expect((await navigate(runtime, '/stories/missing')).status).toBe('completed');
      expect(runtime.route.pathname).toBe('/stories/missing');
      expect(runtime.route.matches.map(match => match.id)).toEqual(['root', 'not-found']);
      expect(runtime.route.params).toEqual({ '*': 'stories/missing' });
      const state = serializeRoutedPreparationState(runtime)!;
      expect(state.skipped).toEqual(['story']);
      expect(state.entries.map(entry => entry.data)).toEqual([{ shown: true }]);
    } finally {
      runtime.dispose();
    }
  });

  it('keeps the catch-all through a hash change, and tries the route again on the next navigation', async () => {
    const runtime = runtimeAt();
    try {
      await navigate(runtime, '/stories/missing');
      await navigate(runtime, '/stories/missing', 'comments');
      expect(runtime.route.hash).toBe('#comments');
      expect(runtime.route.matched?.id).toBe('not-found');

      await navigate(runtime, '/stories/1');
      expect(runtime.route.matched?.id).toBe('story');
      expect(serializeRoutedPreparationState(runtime)!.skipped).toBeUndefined();

      const before = storyCalls;
      await navigate(runtime, '/stories/missing');
      expect(storyCalls).toBe(before + 1);
      expect(runtime.route.matched?.id).toBe('not-found');
    } finally {
      runtime.dispose();
    }
  });

  it('skips the routes inside a layout whose $routed failed', async () => {
    const runtime = runtimeAt();
    try {
      await navigate(runtime, '/shop/7');
      expect(runtime.route.matches.map(match => match.id)).toEqual(['root', 'not-found']);
      expect(serializeRoutedPreparationState(runtime)!.skipped).toEqual(['shop']);
    } finally {
      runtime.dispose();
    }
  });

  it('prepares the first page around it, with the status for the server, and the browser adopts that page', async () => {
    const server = runtimeAt('/stories/missing');
    const browser = runtimeAt('/stories/missing');
    try {
      expect(server.route.matched?.id).toBe('story');
      expect(await prepareInitialRoutedRuntime(server)).toEqual({
        kind: 'error', status: 404, data: { message: 'No such story' }, route: 'story',
      });
      expect(server.route.matched?.id).toBe('not-found');

      // The payload goes through JSON; the browser matches as the server did before preparing.
      const before = storyCalls;
      restoreRoutedPreparationState(browser, JSON.parse(JSON.stringify(serializeRoutedPreparationState(server))));
      expect(browser.route.matched?.id).toBe('not-found');
      expect((await prepareInitialRoutedRuntime(browser, { reusePrepared: true })).kind).toBe('data');
      expect(storyCalls).toBe(before);
    } finally {
      server.dispose();
      browser.dispose();
    }
  });

  it('shows nothing where nothing else matches, and still answers with the status', async () => {
    const lone = createRouteRuntime({
      environment: { location: { href: 'https://app.test/stories/missing' } as Location },
      routes: [{ id: 'story', pattern: '/stories/:id', metadata: { preparations: ['errors-story'] } }],
    });
    try {
      expect(await prepareInitialRoutedRuntime(lone)).toMatchObject({ kind: 'error', status: 404 });
      expect(lone.route.matches).toEqual([]);
    } finally {
      lone.dispose();
    }
  });
});
