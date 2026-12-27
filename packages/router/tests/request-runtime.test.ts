/**
 * The route runtime of a page a server renders (`src/request-runtime.ts`) answers its reads itself,
 * and hands over to the engine for the rest. Both must say the same of the same address.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { createMemoryRouteHistory, createRouteRuntime, setActiveRouteRuntime, type RouteRuntime } from '../src/index';
import { createRequestRouteRuntime, installRouteTable } from '../src/internal';

const runtimes: RouteRuntime[] = [];

function kept(runtime: RouteRuntime): RouteRuntime {
  runtimes.push(runtime);
  return runtime;
}

afterEach(() => {
  // A table connects the active runtime: with none, one of the window's, which answered the clicks
  // of `runtime.test.ts` in a run of every file.
  setActiveRouteRuntime(kept(createRouteRuntime({ environment: {} })));
  installRouteTable([]);
  setActiveRouteRuntime(null);
  for (const runtime of runtimes.splice(0)) runtime.dispose();
});

const entry = (id: string, pattern: string, ownParamNames: string[] = []) => ({ id, pattern, fullPattern: pattern, ownParamNames, chain: [0], metadata: {} });

function installTable(basePath?: string): void {
  setActiveRouteRuntime(kept(createRouteRuntime({ environment: {} })));
  installRouteTable([
    { ...entry('home', '/'), chain: [0] },
    { ...entry('record', '/records/:slug', ['slug']), chain: [1] },
    { ...entry('rest', '/files/*', ['*']), chain: [2] },
  ], basePath);
}

const engineAt = (target: string, basePath?: string): RouteRuntime => {
  const runtime = kept(createRouteRuntime({ routeHistory: createMemoryRouteHistory({ initialEntries: [target] }), ...(basePath === undefined ? {} : { basePath }) }));
  setActiveRouteRuntime(runtime);
  return runtime;
};

const read = ({ route }: RouteRuntime) => ({
  href: route.href, pathname: route.pathname, search: route.search, hash: route.hash, state: route.state, pending: route.pending,
  next: route.next, params: { ...route.params }, matches: route.matches.map((match) => match.id), matched: route.matched?.id ?? null,
  tab: route.query.get('tab'), query: String(route.query), navigationType: route.navigationType, aborted: route.signal.aborted,
});

describe('the route runtime of a page on a server', () => {
  it.each([
    '/', '/records/one', '/records/one/', '/records/one?tab=top', '/records/a%20b?tab=x%26y&tab=2', '/records/%C3%A9', '/records/é?tab=é',
    '/records/../records/one', '/records/./one', '/records/%2e%2e/files/a', '/files/a/b.txt', '/nothing/here', '/records/one?', '/records/one#part',
    '/records/one?tab=a+b', '/records/o"ne', '/records/%zz',
  ])('reads %s as the engine does', (target) => {
    installTable();
    const attempt = (make: () => RouteRuntime): unknown => {
      try {
        return read(make());
      } catch (error) {
        return `threw ${(error as Error).name}`;
      }
    };
    expect(attempt(() => kept(createRequestRouteRuntime(target)))).toEqual(attempt(() => engineAt(target)));
  });

  it('reads below the base the application is mounted at, and refuses an address outside it', () => {
    installTable('/app');
    const runtime = kept(createRequestRouteRuntime('/app/records/one?tab=top', '/app'));
    expect(read(runtime)).toMatchObject({ pathname: '/records/one', matches: ['record'], params: { slug: 'one' }, tab: 'top' });
    expect(() => createRequestRouteRuntime('/records/one', '/app')).toThrow('outside router basePath');
    expect(() => createRequestRouteRuntime('/application', '/app')).toThrow('outside router basePath');
  });

  it('goes on with the engine once a page navigates, for whoever read it before', () => {
    installTable();
    const runtime = kept(createRequestRouteRuntime('/records/one'));
    const seen: string[] = [];
    const stopped: string[] = [];
    runtime.subscribeSelected((route) => route.params.slug, (slug) => { seen.push(String(slug)); });
    const stop = runtime.subscribeSelected((route) => route.pathname, (pathname) => { stopped.push(pathname); });
    expect(seen).toEqual(['one']);
    stop();

    runtime.navigate('/records/two');
    expect(read(runtime)).toMatchObject({ pathname: '/records/two', params: { slug: 'two' } });
    // Told of each place once, and one that stopped listening of none.
    expect(seen).toEqual(['one', 'two']);
    expect(stopped).toEqual(['/records/one']);
    runtime.back();
    expect(runtime.route.pathname).toBe('/records/one');
    expect(seen).toEqual(['one', 'two', 'one']);
  });

  it('keeps no listener that failed as it subscribed', () => {
    installTable();
    const runtime = kept(createRequestRouteRuntime('/'));
    let calls = 0;
    expect(() => runtime.subscribeSelected((route) => route.pathname, () => { calls++; throw new Error('no'); })).toThrow('no');
    runtime.navigate('/records/one');
    expect(calls).toBe(1);
  });

  it('stops its signal when the request ends, read before or after', () => {
    installTable();
    const early = createRequestRouteRuntime('/');
    const { signal } = early.route;
    expect(signal.aborted).toBe(false);
    early.dispose();
    early.dispose();
    expect(signal.aborted).toBe(true);
    const late = createRequestRouteRuntime('/');
    late.dispose();
    expect(late.route.signal.aborted).toBe(true);
  });
});
