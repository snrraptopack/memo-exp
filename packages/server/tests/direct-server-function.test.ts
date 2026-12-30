/**
 * Direct in-process SSR server-function execution (`application-handler.ts`, `http-router.ts`,
 * `fetch-execution.ts`): verifies parity with full HTTP dispatch across arguments, schemas,
 * errors, context isolation, hydration payload serialization, middleware/trace fallbacks,
 * `NODE_ENV=development` JSON loss checks, generators, and recursion limits.
 */
import { describe, expect, it, vi } from 'bun:test';
import { after, createDefine, error, serve } from '../src';
import { createServerFunctionRoutes, type ServerRoute } from '../src/http-router';
import { $fetch, type FetchResource, type StandardSchemaV1 } from '@auwla/data';
import { subscribeFetchResource } from '@auwla/data/internal';
import { defineComponent, defineText, type TextView } from '@auwla/runtime/server';

const DOC = '<!doctype html><html><body><div id="app"><!--ssr-outlet--></div></body></html>';

function registerFnRoutes(
  app: ReturnType<typeof serve>,
  routes: readonly ServerRoute[],
): void {
  const internal = app as unknown as {
    installServerFunctions(routes: readonly ServerRoute[]): void;
    installDocumentTemplate(template: string): void;
  };
  internal.installDocumentTemplate(DOC);
  internal.installServerFunctions(routes);
}

/** Minimal text component that fetches resources, re-renders on settlement, and prints JSON. */
function makeFetchPage(
  name: string,
  setup: () => { readonly resources: readonly FetchResource<unknown>[]; readonly read: () => unknown },
) {
  const Page = function Page(id: string | TextView) {
    if (typeof id === 'object') {
      const view = id;
      const [, writes, scope, frame] = view.setup(() => {
        view.begin();
        const f = scope.enter();
        view.write(() => `<section>${JSON.stringify(result.read() ?? 'pending')}</section>`);
        scope.leave(f);
      });
      const result = setup();
      for (const r of result.resources) {
        subscribeFetchResource(r, () => writes.mark());
      }
      view.write(() => `<section>${JSON.stringify(result.read() ?? 'pending')}</section>`);
      scope.leave(frame);
      return;
    }
    throw new Error('text only');
  };
  defineComponent(Page as never, `./direct-fn-test.tsx#${name}`);
  defineText(Page as never);
  return Page as never;
}

describe('direct in-process SSR server-function path', () => {
  it('handles 0-param, 1-param, encoded, numeric, boolean, optional, and multi-param GET functions identically with matching hydration payload', async () => {
    const app = serve({ define: createDefine() });
    registerFnRoutes(app, createServerFunctionRoutes([
      {
        id: 'items/zero',
        path: '/_fn/items/zero',
        method: 'GET',
        parameters: [],
        handler: () => ({ ok: true, count: 0 }),
      },
      {
        id: 'items/one',
        path: '/_fn/items/one',
        method: 'GET',
        parameters: [{ name: 'slug', queryKind: 'string' }],
        handler: async (_ctx, slug) => ({ slug, len: String(slug).length }),
      },
      {
        id: 'items/typed',
        path: '/_fn/items/typed',
        method: 'GET',
        parameters: [
          { name: 'id', queryKind: 'number' },
          { name: 'flag', queryKind: 'boolean' },
          { name: 'opt', queryKind: 'string', optional: true },
        ],
        handler: (_ctx, id, flag, opt) => ({ id, flag, opt: opt ?? 'default' }),
      },
    ]));

    const Page = makeFetchPage('MultiPage', () => {
      const a = $fetch('/_fn/items/zero');
      const b = $fetch('/_fn/items/one', { query: { slug: 'blue-hour' } });
      const c = $fetch('/_fn/items/one', { query: { slug: 'a b+c%20d' } });
      const d = $fetch('/_fn/items/typed', { query: { id: 42, flag: true } });
      return {
        resources: [a, b, c, d],
        read: () => (a.pending || b.pending || c.pending || d.pending ? undefined : { a: a.data, b: b.data, c: c.data, d: d.data }),
      };
    });
    app.ssr(Page);

    const response = await app.fetch(new Request('http://app.test/'));
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('"slug":"blue-hour"');
    expect(html).toContain('"slug":"a b+c%20d"');
    expect(html).toContain('"id":42,"flag":true,"opt":"default"');

    const payloadMatch = html.match(/<script type="application\/aw\+json"[^>]*>([\s\S]*?)<\/script>/);
    expect(payloadMatch).not.toBeNull();
    const payload = JSON.parse(payloadMatch![1]!) as {
      state: { sources: Array<{ sourceId: string; snapshot: { status: string; data: unknown } }> };
    };
    expect(payload.state.sources).toHaveLength(4);
    expect(payload.state.sources.map(s => s.snapshot.data)).toEqual([
      { ok: true, count: 0 },
      { slug: 'blue-hour', len: 9 },
      { slug: 'a b+c%20d', len: 9 },
      { id: 42, flag: true, opt: 'default' },
    ]);
  });

  it('validates Standard Schema GET inputs and returns 400 without invoking onError on invalid input', async () => {
    const onError = vi.fn(() => new Response('boom', { status: 500 }));
    const schema: StandardSchemaV1<unknown, { n: number }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(value) {
          if (typeof value === 'object' && value !== null && typeof (value as { n?: unknown }).n === 'number') {
            return { value: value as { n: number } };
          }
          return { issues: [{ message: 'n must be a number' }] };
        },
      },
    };
    const app = serve({ define: createDefine(), onError });
    registerFnRoutes(app, createServerFunctionRoutes([
      {
        id: 'math/double',
        path: '/_fn/math/double',
        method: 'GET',
        parameters: [{ name: 'input' }],
        schemaInput: true,
        input: schema,
        handler: (_ctx, input) => ({ doubled: (input as { n: number }).n * 2 }),
      },
    ]));

    const Page = makeFetchPage('SchemaPage', () => {
      const ok = $fetch('/_fn/math/double', { query: { input: JSON.stringify({ n: 21 }) } });
      const bad = $fetch('/_fn/math/double', { query: { input: JSON.stringify({ n: 'nope' }) } });
      return {
        resources: [ok, bad],
        read: () => (ok.pending || bad.pending ? undefined : { ok: ok.data, badStatus: bad.error?.status }),
      };
    });
    app.ssr(Page);

    const html = await (await app.fetch(new Request('http://app.test/'))).text();
    expect(html).toContain('"doubled":42');
    expect(html).toContain('"badStatus":400');
    expect(onError).not.toHaveBeenCalled();
  });

  it('isolates context.state, shares requestId, forwards cookies/auth headers lazily, and clones returned objects', async () => {
    const sharedSource = { tags: ['alpha'] };
    const seenHeaders: string[] = [];
    const seenIds = new Set<string>();
    const seenStates: unknown[] = [];
    const app = serve({ define: createDefine() });
    registerFnRoutes(app, createServerFunctionRoutes([
      {
        id: 'ctx/inspect',
        path: '/_fn/ctx/inspect',
        method: 'GET',
        parameters: [{ name: 'slot', queryKind: 'string' }],
        handler: async (ctx, slot) => {
          (ctx.state as Record<string, unknown>).marker = slot;
          seenStates.push((ctx.state as Record<string, unknown>).marker);
          seenIds.add(ctx.requestId);
          seenHeaders.push(`${ctx.request.headers.get('authorization')}|${ctx.url.pathname}`);
          return sharedSource;
        },
      },
    ]));

    const Page = makeFetchPage('IsolationPage', () => {
      const a = $fetch<{ tags: string[] }>('/_fn/ctx/inspect', { query: { slot: 'A' } });
      const b = $fetch<{ tags: string[] }>('/_fn/ctx/inspect', { query: { slot: 'B' } });
      let mutated = false;
      return {
        resources: [a, b],
        read: () => {
          if (a.pending || b.pending) return undefined;
          if (!mutated) {
            mutated = true;
            // Mutate the page's copy in place — must neither mutate `sharedSource` nor corrupt hydration payload!
            a.data!.tags.push('mutated-in-render');
          }
          return { aTags: a.data!.tags, bTags: b.data!.tags };
        },
      };
    });
    app.ssr(Page);

    const html = await (await app.fetch(new Request('http://app.test/', {
      headers: { authorization: 'Bearer tok-123', 'x-request-id': 'req-shared' },
    }))).text();

    // Server-side source was never mutated
    expect(sharedSource.tags).toEqual(['alpha']);
    // Sibling call got its own unmutated clone
    expect(html).toContain('"bTags":["alpha"]');
    // Hydration payload carries the original unmutated server answer so the browser doesn't duplicate the push
    const payload = JSON.parse(html.match(/<script type="application\/aw\+json"[^>]*>([\s\S]*?)<\/script>/)![1]!);
    expect(payload.state.sources[0].snapshot.data).toEqual({ tags: ['alpha'] });
    expect(seenIds).toEqual(new Set(['req-shared']));
    expect(seenHeaders).toEqual(['Bearer tok-123|/_fn/ctx/inspect', 'Bearer tok-123|/_fn/ctx/inspect']);
    expect(seenStates).toEqual(['A', 'B']);
  });

  it('preserves expected error() responses and routes thrown exceptions through onError', async () => {
    const onError = vi.fn(() => error({ message: 'caught-by-onError' }, { status: 503 }));
    const app = serve({ define: createDefine(), onError });
    registerFnRoutes(app, createServerFunctionRoutes([
      {
        id: 'err/expected',
        path: '/_fn/err/expected',
        method: 'GET',
        parameters: [],
        handler: () => error({ message: 'missing' }, { status: 404 }),
      },
      {
        id: 'err/thrown',
        path: '/_fn/err/thrown',
        method: 'GET',
        parameters: [],
        handler: async () => { throw new Error('boom'); },
      },
    ]));

    const Page = makeFetchPage('ErrorPage', () => {
      const a = $fetch('/_fn/err/expected');
      const b = $fetch('/_fn/err/thrown');
      return {
        resources: [a, b],
        read: () => (a.pending || b.pending ? undefined : { a: a.error?.status, b: b.error?.status }),
      };
    });
    app.ssr(Page);

    const html = await (await app.fetch(new Request('http://app.test/'))).text();
    expect(html).toContain('"a":404,"b":503');
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('runs middleware and onTrace when present (falling back cleanly to full router.dispatch)', async () => {
    const calls: string[] = [];
    const traced: string[] = [];
    const app = serve({
      define: createDefine(),
      onTrace: (event) => { traced.push(`${event.kind}:${event.name}`); },
    });
    app.use('/_fn', async (_ctx, next) => {
      calls.push('group-mw');
      return next();
    });
    registerFnRoutes(app, createServerFunctionRoutes([
      {
        id: 'mw/secret',
        path: '/_fn/mw/secret',
        method: 'GET',
        parameters: [],
        handler: () => ({ secret: 7 }),
      },
    ]));

    const Page = makeFetchPage('MwPage', () => {
      const r = $fetch('/_fn/mw/secret');
      return { resources: [r], read: () => (r.pending ? undefined : r.data) };
    });
    app.ssr(Page);

    const html = await (await app.fetch(new Request('http://app.test/'))).text();
    expect(html).toContain('"secret":7');
    expect(calls).toEqual(['group-mw']);
    expect(traced.some(t => t === 'function:mw/secret')).toBe(true);
  });

  it('enforces NODE_ENV=development jsonLoss checks and consumes first yield of async generators', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    const onError = vi.fn((err: unknown) => error({ message: err instanceof Error ? err.message : String(err) }, { status: 500 }));
    try {
      const app = serve({ define: createDefine(), onError });
      registerFnRoutes(app, createServerFunctionRoutes([
        {
          id: 'dev/loss',
          path: '/_fn/dev/loss',
          method: 'GET',
          parameters: [],
          handler: () => ({ created: new Map([['a', 1]]) }),
        },
        {
          id: 'dev/gen',
          path: '/_fn/dev/gen',
          method: 'GET',
          parameters: [],
          handler: async function* () {
            yield { step: 1 };
            yield { step: 2 };
          },
        },
      ]));

      const Page = makeFetchPage('DevPage', () => {
        const loss = $fetch('/_fn/dev/loss');
        const gen = $fetch('/_fn/dev/gen');
        return {
          resources: [loss, gen],
          read: () => (loss.pending || gen.pending ? undefined : { lossStatus: loss.error?.status, gen: gen.data }),
        };
      });
      app.ssr(Page);

      const html = await (await app.fetch(new Request('http://app.test/'))).text();
      expect(html).toContain('"lossStatus":500');
      expect(html).toContain('"gen":{"step":1}');
      expect(onError).toHaveBeenCalledTimes(1);
    } finally {
      if (prev === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prev;
    }
  });

  it('completes synchronous GET server functions on pass 1 and honors resource.update() in hydration payload', async () => {
    const app = serve({ define: createDefine() });
    registerFnRoutes(app, createServerFunctionRoutes([
      {
        id: 'sync/value',
        path: '/_fn/sync/value',
        method: 'GET',
        parameters: [],
        handler: () => ({ v: 1 }),
      },
    ]));

    let sawPendingOnFirstPass = false;
    const Page = makeFetchPage('SyncPage', () => {
      const r = $fetch<{ v: number }>('/_fn/sync/value');
      if (r.pending) sawPendingOnFirstPass = true;
      r.update(() => ({ v: 99 }));
      return { resources: [r], read: () => r.data };
    });
    app.ssr(Page);

    const html = await (await app.fetch(new Request('http://app.test/'))).text();
    expect(sawPendingOnFirstPass).toBe(false);
    expect(html).toContain('"v":99');
    const payload = JSON.parse(html.match(/<script type="application\/aw\+json"[^>]*>([\s\S]*?)<\/script>/)![1]!);
    expect(payload.state.sources[0].snapshot.data).toEqual({ v: 99 });
  });

  it('enforces recursion depth limit when a direct server function recursively fetches itself', async () => {
    const app = serve({ define: createDefine() });
    registerFnRoutes(app, createServerFunctionRoutes([
      {
        id: 'loop/self',
        path: '/_fn/loop/self',
        method: 'GET',
        parameters: [{ name: 'n', queryKind: 'number' }],
        handler: async (_ctx, n) => {
          const next = $fetch('/_fn/loop/self', { query: { n: Number(n) + 1 } });
          await new Promise<void>((resolve) => {
            if (!next.pending) { resolve(); return; }
            const stop = subscribeFetchResource(next, (snap) => {
              if (!snap.pending) { stop(); resolve(); }
            });
          });
          if (next.error) throw next.error;
          return next.data;
        },
      },
    ]));

    const Page = makeFetchPage('LoopPage', () => {
      const r = $fetch('/_fn/loop/self', { query: { n: 0 } });
      return { resources: [r], read: () => (r.pending ? undefined : { err: r.error?.message ?? 'none' }) };
    });
    app.ssr(Page);

    const response = await app.fetch(new Request('http://app.test/'));
    const html = await response.text();
    // Terminates cleanly with a 500 error rather than hanging infinitely
    expect(html).not.toContain('"err":"none"');
  });

  it('aborts ctx.request.signal inside a running direct server function when resource.abort() is called', async () => {
    let signalAborted = false;
    let releaseHandler!: () => void;
    const handlerStarted = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });
    const app = serve({ define: createDefine() });
    registerFnRoutes(app, createServerFunctionRoutes([
      {
        id: 'cancel/slow',
        path: '/_fn/cancel/slow',
        method: 'GET',
        parameters: [],
        handler: async (ctx) => {
          const sig = ctx.request.signal;
          sig.addEventListener('abort', () => { signalAborted = true; }, { once: true });
          releaseHandler();
          await new Promise<void>((resolve) => {
            if (sig.aborted) { signalAborted = true; resolve(); return; }
            sig.addEventListener('abort', () => resolve(), { once: true });
            setTimeout(resolve, 200);
          });
          return { done: true };
        },
      },
    ]));

    const Page = makeFetchPage('CancelPage', () => {
      const r = $fetch('/_fn/cancel/slow');
      void handlerStarted.then(() => r.abort());
      return { resources: [r], read: () => ({ status: r.status }) };
    });
    app.ssr(Page);

    await app.fetch(new Request('http://app.test/'));
    expect(signalAborted).toBe(true);
  });

  it('routes async generator errors thrown before first yield through custom onError with HTTP status', async () => {
    const onError = vi.fn(() => error({ message: 'generator-failed' }, { status: 503 }));
    const app = serve({ define: createDefine(), onError });
    registerFnRoutes(app, createServerFunctionRoutes([
      {
        id: 'gen/fail',
        path: '/_fn/gen/fail',
        method: 'GET',
        parameters: [],
        handler: async function* () {
          await Promise.resolve();
          throw new Error('boom-before-yield');
        },
      },
    ]));

    let capturedError: { kind?: string; status?: number | null } | null = null;
    const Page = makeFetchPage('GenFailPage', () => {
      const r = $fetch('/_fn/gen/fail');
      return {
        resources: [r],
        read: () => {
          if (r.pending) return undefined;
          capturedError = r.error ? { kind: r.error.kind, status: r.error.status } : null;
          return { status: r.error?.status ?? null, kind: r.error?.kind ?? null };
        },
      };
    });
    app.ssr(Page);

    const html = await (await app.fetch(new Request('http://app.test/'))).text();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(capturedError).toEqual({ kind: 'http', status: 503 });
    expect(html).toContain('"status":503,"kind":"http"');
  });

  it('runs after() scheduled by a direct server function as soon as that function answers, before the page finishes', async () => {
    let resolveAfter!: () => void;
    const afterCompleted = new Promise<void>((resolve) => { resolveAfter = resolve; });
    let afterVisibleToSecondFn = false;

    const app = serve({ define: createDefine() });
    registerFnRoutes(app, createServerFunctionRoutes([
      {
        id: 'life/first',
        path: '/_fn/life/first',
        method: 'GET',
        parameters: [],
        handler: async () => {
          after(() => { resolveAfter(); });
          return { first: true };
        },
      },
      {
        id: 'life/second',
        path: '/_fn/life/second',
        method: 'GET',
        parameters: [],
        handler: async () => {
          const winner = await Promise.race([
            afterCompleted.then(() => 'after'),
            new Promise<string>((resolve) => setTimeout(() => resolve('timeout'), 150)),
          ]);
          afterVisibleToSecondFn = winner === 'after';
          return { sawAfter: afterVisibleToSecondFn };
        },
      },
    ]));

    const Page = makeFetchPage('LifecyclePage', () => {
      const a = $fetch('/_fn/life/first');
      const b = $fetch('/_fn/life/second');
      return {
        resources: [a, b],
        read: () => (a.pending || b.pending ? undefined : { a: a.data, b: b.data }),
      };
    });
    app.ssr(Page);

    const html = await (await app.fetch(new Request('http://app.test/'))).text();
    expect(afterVisibleToSecondFn).toBe(true);
    expect(html).toContain('"sawAfter":true');
  });
});
