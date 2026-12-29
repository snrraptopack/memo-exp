import { describe, expect, it } from 'bun:test';
import {
  createRouteManifest,
  createRouteRuntime,
} from '../src';

describe('route manifest', () => {
  const manifest = createRouteManifest([
    {
      id: 'build',
      parentId: 'project',
      pattern: '/builds/:buildId',
      metadata: { title: 'Build' },
    },
    { id: 'root', pattern: '/' },
    { id: 'organization', parentId: 'root', pattern: '/organizations/:orgId' },
    { id: 'project', parentId: 'organization', pattern: '/projects/:projectId' },
    { id: 'organization-new', parentId: 'root', pattern: '/organizations/new' },
    { id: 'not-found', parentId: 'root', pattern: '/*' },
  ]);

  it('precomposes out-of-order nested definitions and builds by route ID', () => {
    expect(manifest.get('build')).toEqual(expect.objectContaining({
      pattern: '/builds/:buildId',
      fullPattern: '/organizations/:orgId/projects/:projectId/builds/:buildId',
      depth: 3,
    }));
    expect(manifest.build('build', {
      params: { orgId: 'acme', projectId: 'compiler', buildId: 42 },
      query: { tab: 'logs' },
      hash: 'latest',
    })).toBe(
      '/organizations/acme/projects/compiler/builds/42?tab=logs#latest',
    );
    expect(() => manifest.build('missing')).toThrow("Unknown route ID 'missing'");
  });

  it('resolves complete active chains with parameters owned by each route', () => {
    const matches = manifest.matchAll(
      '/organizations/acme/projects/compiler/builds/build-7',
    );

    expect(matches.map(match => match.id)).toEqual([
      'root',
      'organization',
      'project',
      'build',
    ]);
    expect(matches.map(match => match.params)).toEqual([
      {},
      { orgId: 'acme' },
      { projectId: 'compiler' },
      { buildId: 'build-7' },
    ]);
    expect(matches[3]?.metadata).toEqual({ title: 'Build' });
    expect(matches[2]?.pathname).toBe('/organizations/acme/projects/compiler');
  });

  it('keeps static precedence and terminal fallback routes', () => {
    expect(manifest.match('/organizations/new')?.id).toBe('organization-new');
    expect(manifest.match('/missing/deep/path')).toEqual(expect.objectContaining({
      id: 'not-found',
      params: { '*': 'missing/deep/path' },
    }));
  });

  it('resolves repeated slashes, encoded segments, and empty wildcards without throwing', () => {
    const local = createRouteManifest([
      { id: 'root', pattern: '/' },
      { id: 'cafe', parentId: 'root', pattern: '/caf\u00e9' },
      { id: 'menu', parentId: 'cafe', pattern: '/menu/:item' },
      { id: 'docs', parentId: 'root', pattern: '/docs/*' },
    ]);
    expect(local.matchAll('/caf%C3%A9//menu/tea').map(match => match.id))
      .toEqual(['root', 'cafe', 'menu']);
    expect(local.match('/caf%C3%A9/menu/tea')?.params).toEqual({ item: 'tea' });
    expect(local.match('/docs')?.params).toEqual({ '*': '' });
    expect(local.match('/docs/a/b')?.params).toEqual({ '*': 'a/b' });
  });

  it('lets the runtime publish a generated nested chain atomically', () => {
    const runtime = createRouteRuntime({
      environment: {},
      resolver: manifest.resolve.bind(manifest),
    });
    const received: string[] = [];
    runtime.subscribe(snapshot => {
      received.push(`${snapshot.pathname}:${snapshot.matches.length}`);
    });

    runtime.navigate('/organizations/:orgId/projects/:projectId/builds/:buildId', {
      params: { orgId: 'acme', projectId: 'compiler', buildId: '7' },
    });

    expect(runtime.route.params).toEqual({
      orgId: 'acme',
      projectId: 'compiler',
      buildId: '7',
    });
    expect(received).toEqual(['/:1', '/organizations/acme/projects/compiler/builds/7:4']);
    runtime.dispose();
  });

  it('rejects invalid parent graphs and ambiguous active parameters', () => {
    expect(() => createRouteManifest([
      { id: 'child', parentId: 'missing', pattern: '/child' },
    ])).toThrow("missing parent 'missing'");

    expect(() => createRouteManifest([
      { id: 'first', parentId: 'second', pattern: '/first' },
      { id: 'second', parentId: 'first', pattern: '/second' },
    ])).toThrow('parent cycle');

    expect(() => createRouteManifest([
      { id: 'parent', pattern: '/organizations/:id' },
      { id: 'child', parentId: 'parent', pattern: '/projects/:id' },
    ])).toThrow("shadows active parameter 'id'");

    expect(() => createRouteManifest([
      { id: 'one', pattern: '/users/:id' },
      { id: 'two', pattern: '/users/:name' },
    ])).toThrow('Ambiguous routes');
  });

  it('fast-matches static and single-chain dynamic routes while honoring skipped routes and region identities', async () => {
    const { createPreparedRouteMatcher } = await import('../src/prepared-matcher');
    const { renewRouteRegions, routeRegionIdentity } = await import('../src/region-identity');
    const matcher = createPreparedRouteMatcher([
      { id: 'home', pattern: '/', fullPattern: '/', ownParamNames: [], chain: [0], metadata: { kind: 'home' } },
      { id: 'record', pattern: '/records/:slug', fullPattern: '/records/:slug', ownParamNames: ['slug'], chain: [1] },
      { id: 'fallback', pattern: '/*', fullPattern: '/*', ownParamNames: ['*'], chain: [2] },
    ]);

    const home1 = matcher('/');
    const home2 = matcher('/');
    expect(home1).toBe(home2);
    expect(home1[0]).toEqual({ id: 'home', pattern: '/', pathname: '/', params: {}, metadata: { kind: 'home' } });

    // Skipped routes bypass the static fast cache and fall back to the wildcard route.
    const skippedHome = matcher('/', new Set(['home']));
    expect(skippedHome.map(m => m.id)).toEqual(['fallback']);

    // Single-chain dynamic route extracts params without re-matching.
    const dyn = matcher('/records/blue-hour');
    expect(dyn).toHaveLength(1);
    expect(dyn[0]!.id).toBe('record');
    expect(dyn[0]!.params).toEqual({ slug: 'blue-hour' });
    expect(dyn[0]!.pathname).toBe('/records/blue-hour');

    // Region identity matches JSON.stringify verbatim for plain, escaped, and renewed routes.
    const { readonlyQuery } = await import('../src/route-query');
    const makeState = (matches: typeof home1) => ({
      href: 'http://auwla.local/',
      pathname: matches[0]?.pathname ?? '/',
      search: '',
      hash: '',
      query: readonlyQuery(''),
      params: matches[0]?.params ?? {},
      matches,
      matched: matches[0] ?? null,
      state: null,
      navigationType: 'load' as const,
      pending: false,
      next: null,
      signal: new AbortController().signal,
    });
    const plainState = makeState(dyn);
    expect(routeRegionIdentity(plainState, 'record')).toBe(JSON.stringify(['record', '/records/blue-hour']));
    expect(routeRegionIdentity(plainState, 'record')).toBe(JSON.stringify(['record', '/records/blue-hour']));
    renewRouteRegions(plainState);
    const renewedState = makeState(matcher('/records/blue-hour'));
    // Different RouteState object starts at generation 0; same object increments generation.
    expect(routeRegionIdentity(renewedState, 'record')).toBe(JSON.stringify(['record', '/records/blue-hour']));
    const escapedMatches = matcher('/records/a%22b');
    const escapedState = makeState(escapedMatches);
    expect(routeRegionIdentity(escapedState, 'record')).toBe(JSON.stringify(['record', escapedMatches[0]!.pathname]));

    // A layout and its index child share the same path; staticMatches must never shadow the child.
    const layoutManifest = createRouteManifest([
      { id: 'team', pattern: '/team' },
      { id: 'index', pattern: '/', parentId: 'team' },
    ]);
    expect(layoutManifest.matchAll('/team').map((match) => match.id)).toEqual(['team', 'index']);
  });
});
