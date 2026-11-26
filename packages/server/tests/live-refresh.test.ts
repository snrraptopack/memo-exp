import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, expect, it, vi } from 'bun:test';
import {
  createServerFunctionRoutes,
  createServerRouter,
  type ServerFunctionRouteDefinition,
  type ServerMiddleware,
} from '../src/http-router';
import { liveHub } from '../src/live';

const flush = async () => { for (let index = 0; index < 40; index++) await Promise.resolve(); };
const decode = (chunk: ReadableStreamReadResult<Uint8Array>) => new TextDecoder().decode(chunk.value);

/** Open a direct live stream and collect its frames, leaving out heartbeats. */
async function open(
  router: Pick<ReturnType<typeof createServerRouter>, 'fetch'>,
  options: { multiplex?: boolean; headers?: Record<string, string>; query?: string } = {},
) {
  const url = '/_fn/payment' + (options.query ?? '');
  const response = await router.fetch(options.multiplex
    ? new Request('https://app.test/_memoized/live', {
      method: 'POST',
      headers: { ...options.headers, 'content-type': 'application/json', 'x-mmd-multiplex': '1' },
      body: JSON.stringify({ version: 1, revision: 1, subscribe: [{ id: 'payment', url, page: false }], unsubscribe: [] }),
    })
    : new Request('https://app.test' + url, { headers: { ...options.headers, 'x-mmd-stream': 'live' } }));
  const reader = response.body!.getReader();
  const frames: string[] = [];
  void (async () => {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return;
      const text = decode(chunk);
      if (!text.startsWith(':') && !text.startsWith('event: session\n')) frames.push(text);
    }
  })();
  return { reader, frames };
}

describe('live refresh callback', () => {
  it('picks the next check from each result, pauses with false, and resumes after an invalidation', async () => {
    vi.useFakeTimers();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      let state = 'pending', checks = 0;
      const services = {};
      const router = createServerRouter({ services, routes: createServerFunctionRoutes([{
        id: 'payment', path: '/_fn/payment', method: 'GET', parameters: [], live: () => ['payment'],
        refresh: (payment: unknown) => {
          const current = (payment as { state: string }).state;
          if (current === 'pending') return '5s';
          if (current === 'failed') return '1m'; // a late payment can still arrive
          return false; // final
        },
        handler() { checks++; return { state }; },
      }]) });
      const stream = await open(router);
      reader = stream.reader;
      const after = async (milliseconds: number) => { vi.advanceTimersByTime(milliseconds); await flush(); };

      await flush();
      expect(stream.frames).toHaveLength(1);
      expect(checks).toBe(1);

      // Pending: every 5 seconds. An unchanged answer sends nothing.
      await after(4_999); expect(checks).toBe(1);
      await after(1); expect(checks).toBe(2); expect(stream.frames).toHaveLength(1);

      // Failed: the reader gets it, and checks slow to a minute.
      state = 'failed';
      await after(5_000); expect(checks).toBe(3); expect(stream.frames.at(-1)).toContain('"failed"');
      await after(59_999); expect(checks).toBe(3);
      await after(1); expect(checks).toBe(4);

      // Final: no more checks, however long it stays open.
      state = 'succeeded';
      await after(60_000); expect(checks).toBe(5); expect(stream.frames.at(-1)).toContain('"succeeded"');
      await after(3_600_000); expect(checks).toBe(5);

      // A change told by the app (a webhook, an updates key) still arrives, and its result
      // decides again: pending, so checks resume.
      state = 'pending';
      liveHub(services).invalidate(['payment']); await flush();
      expect(checks).toBe(6); expect(stream.frames.at(-1)).toContain('"pending"');
      await after(5_000); expect(checks).toBe(7);

      await reader.cancel(); await flush();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      await reader?.cancel();
      vi.useRealTimers();
    }
  });

  it('fails the read when the callback returns something that is not a duration or false', async () => {
    const reports: unknown[] = [];
    const router = createServerRouter({
      onError(failure) { reports.push(failure); return new Response('private', { status: 500 }); },
      routes: createServerFunctionRoutes([{
        id: 'payment', path: '/_fn/payment', method: 'GET', parameters: [], live: () => ['payment'],
        refresh: () => 'soon', handler: () => ({ state: 'pending' }),
      }]),
    });
    const stream = await open(router);
    try {
      await waitForFrame(stream.frames);
      expect(stream.frames[0]).toStartWith('event: error');
      expect(stream.frames[0]).toContain('Live query failed');
      expect(String(reports[0])).toContain("refresh takes a duration like '30s' or '5m'");
    } finally {
      await stream.reader.cancel();
    }
  });
});

describe('shared live refresh', () => {
  it.each([false, true])('runs one check for two readers and cancels only when they both leave (multiplex=%s)', async multiplex => {
    vi.useFakeTimers();
    const streams: Awaited<ReturnType<typeof open>>[] = [];
    const firstCheck = Promise.withResolvers<number>();
    const lastCheck = Promise.withResolvers<number>();
    try {
      let reads = 0;
      let requests = 0;
      const signals: AbortSignal[] = [];
      const requestIds: (number | undefined)[] = [];
      const scope = new AsyncLocalStorage<number>();
      const router = createServerRouter({
        middleware: [(_context, next) => scope.run(++requests, next)],
        routes: createServerFunctionRoutes([{
          id: 'payment', path: '/_fn/payment', method: 'GET', parameters: [],
          live: () => ['payment'],
          refresh: 1000,
          handler({ request }) {
            reads++;
            if (reads <= 2) return { amount: 0 };
            signals.push(request.signal);
            requestIds.push(scope.getStore());
            const gate = reads === 3 ? firstCheck : lastCheck;
            return gate.promise.then(amount => ({ amount }));
          },
        }]),
      });

      const first = await open(router, { multiplex });
      streams.push(first);
      const second = await open(router, { multiplex });
      streams.push(second);
      await flush();
      expect([requests, reads]).toEqual([2, 2]);
      expect(first.frames.at(-1)).toContain('"amount":0');
      expect(second.frames.at(-1)).toContain('"amount":0');

      vi.advanceTimersByTime(1000);
      await flush();
      expect(reads).toBe(3);
      await first.reader.cancel();
      expect(signals[0]?.aborted).toBe(false);
      firstCheck.resolve(1);
      await flush();
      expect(second.frames.at(-1)).toContain('"amount":1');

      vi.advanceTimersByTime(1000);
      await flush();
      expect(reads).toBe(4);
      expect(requestIds).toEqual([1, 2]);
      await second.reader.cancel();
      expect(signals[1]?.aborted).toBe(true);
      lastCheck.resolve(2);
      await flush();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      firstCheck.resolve(0);
      lastCheck.resolve(0);
      await Promise.all(streams.map(stream => stream.reader.cancel()));
      vi.useRealTimers();
    }
  });

  it.each(['input', 'cookie', 'state'] as const)('isolates different %s under the same live key', async difference => {
    vi.useFakeTimers();
    const streams: Awaited<ReturnType<typeof open>>[] = [];
    try {
      let reads = 0;
      let requests = 0;
      const router = createServerRouter({
        createState: () => ({ owner: difference === 'state' ? ++requests : 0 }),
        routes: createServerFunctionRoutes<{ owner: number }, unknown, object>([{
          id: 'payment', path: '/_fn/payment', method: 'GET',
          parameters: [{ name: 'id', optional: false, queryKind: 'number' }],
          live: () => ['payment'],
          refresh: 1000,
          handler({ request, state }, id) {
            reads++;
            return { id, cookie: request.headers.get('cookie'), owner: state.owner, reads };
          },
        }]),
      });
      const first = await open(router, { query: '?id=1', headers: { cookie: 'session=one' } });
      streams.push(first);
      const second = await open(router, {
        query: difference === 'input' ? '?id=2' : '?id=1',
        headers: { cookie: difference === 'cookie' ? 'session=two' : 'session=one' },
      });
      streams.push(second);
      await flush();
      vi.advanceTimersByTime(1000);
      await flush();
      expect(reads).toBe(4);
      const field = difference === 'input' ? '"id":2'
        : difference === 'cookie' ? '"cookie":"session=two"' : '"owner":2';
      expect(first.frames.at(-1)).not.toContain(field);
      expect(second.frames.at(-1)).toContain(field);
    } finally {
      await Promise.all(streams.map(stream => stream.reader.cancel()));
      vi.useRealTimers();
    }
  });

  /** Two different people's streams of one function. Each has their own cookie and user in state. */
  async function twoPeople(
    handler: ServerFunctionRouteDefinition<{ user: string }, unknown, object>['handler'],
    run: (people: {
      first: Awaited<ReturnType<typeof open>>;
      second: Awaited<ReturnType<typeof open>>;
      after(milliseconds: number): Promise<void>;
    }) => Promise<void>,
    options: { multiplex?: boolean; middleware?: ServerMiddleware<{ user: string }, unknown, object>[]; platform?: () => unknown } = {},
  ) {
    vi.useFakeTimers();
    const streams: Awaited<ReturnType<typeof open>>[] = [];
    try {
      const router = createServerRouter<{ user: string }, unknown, object>({
        createState: request => ({ user: request.headers.get('cookie')! }),
        createPlatform: options.platform,
        middleware: options.middleware,
        routes: createServerFunctionRoutes<{ user: string }, unknown, object>([{
          id: 'payment', path: '/_fn/payment', method: 'GET', parameters: [], live: () => ['payment'], refresh: 1000, handler,
        }]),
      });
      const first = await open(router, { multiplex: options.multiplex, headers: { cookie: 'ada' } });
      streams.push(first);
      const second = await open(router, { multiplex: options.multiplex, headers: { cookie: 'grace' } });
      streams.push(second);
      await flush();
      await run({ first, second, after: async milliseconds => { vi.advanceTimersByTime(milliseconds); await flush(); } });
    } finally {
      await Promise.all(streams.map(stream => stream.reader.cancel()));
      vi.useRealTimers();
    }
  }

  it.each([false, true])('two people share a check when the handler reads nothing of their requests (multiplex=%s)', async multiplex => {
    let reads = 0;
    await twoPeople(({ services, url, params }) => ({ amount: ++reads, services: typeof services, path: url.pathname, params }), async ({ first, second, after }) => {
      expect(reads).toBe(2);
      await after(1000);
      expect(reads).toBe(3);
      // The shared stream sends the changed field as a patch.
      const amount = (value: number) => new RegExp(`"(?:amount|value)":${value}\\b`);
      expect(first.frames.at(-1)).toMatch(amount(3));
      expect(second.frames.at(-1)).toMatch(amount(3));
      await after(1000);
      expect(reads).toBe(4);

      // The other person's checks go on when the one whose read ran leaves.
      await first.reader.cancel();
      await after(1000);
      expect(reads).toBe(5);
      expect(second.frames.at(-1)).toMatch(amount(5));
    }, { multiplex });
  });

  it.each(['state', 'request', 'spread'] as const)('two people never share a check whose handler reads their %s', async read => {
    let reads = 0;
    await twoPeople(context => {
      const count = ++reads;
      if (read === 'state') return { user: context.state.user, count };
      if (read === 'request') return { user: context.request.headers.get('cookie'), count };
      const copy = { ...context };
      return { user: copy.state.user, count };
    }, async ({ first, second, after }) => {
      await after(1000);
      expect(reads).toBe(4);
      for (const frame of first.frames) expect(frame).not.toContain('grace');
      for (const frame of second.frames) expect(frame).not.toContain('ada');
      await after(1000);
      expect(reads).toBe(6);
    });
  });

  it('a check that starts reading the person answers only that person', async () => {
    let personal = false;
    let reads = 0;
    await twoPeople(async context => {
      const count = ++reads;
      await Promise.resolve();
      return { count, user: personal ? context.state.user : null };
    }, async ({ first, second, after }) => {
      await after(1000);
      expect(reads).toBe(3);

      personal = true;
      await after(1000);
      // The shared check, then the other person's own, at once.
      expect(reads).toBe(5);
      expect(first.frames.at(-1)).toContain('"user":"ada"');
      expect(second.frames.at(-1)).toContain('"user":"grace"');
      for (const frame of first.frames) expect(frame).not.toContain('grace');
      for (const frame of second.frames) expect(frame).not.toContain('ada');

      // From then on each has a schedule of their own.
      await after(1000);
      expect(reads).toBe(7);
      expect(first.frames.at(-1)).toContain('"user":"ada"');
      expect(second.frames.at(-1)).toContain('"user":"grace"');
    });
  });

  it('a check two people share does not see either one through async storage', async () => {
    const scope = new AsyncLocalStorage<string>();
    const seen: (string | undefined)[] = [];
    await twoPeople(() => {
      seen.push(scope.getStore());
      return { reads: seen.length };
    }, async ({ after }) => {
      await after(1000);
      expect(seen).toEqual(['ada', 'grace', undefined]);
    }, { middleware: [(context, next) => scope.run(context.request.headers.get('cookie')!, next)] });
  });

  // A built Node server gives each request a platform of its own (`{ incoming, outgoing }`).
  it('shares between requests with a platform of their own when the handler never reads it', async () => {
    let reads = 0;
    await twoPeople(() => ({ reads: ++reads }), async ({ after }) => {
      await after(1000);
      expect(reads).toBe(3);
    }, { platform: () => ({ waitUntil() {} }) });
  });

  it('does not share between requests whose platform the handler reads', async () => {
    let reads = 0;
    await twoPeople(({ platform }) => ({ reads: ++reads, wait: typeof (platform as { waitUntil?: unknown }).waitUntil }), async ({ after }) => {
      await after(1000);
      expect(reads).toBe(4);
    }, { platform: () => ({ waitUntil() {} }) });
  });

  it('a person the middleware refuses gets no shared result', async () => {
    let reads = 0;
    vi.useFakeTimers();
    const streams: Awaited<ReturnType<typeof open>>[] = [];
    try {
      const router = createServerRouter({
        middleware: [(context, next) => context.request.headers.has('cookie') ? next() : new Response('Sign in', { status: 401 })],
        routes: createServerFunctionRoutes([{
          id: 'payment', path: '/_fn/payment', method: 'GET', parameters: [], live: () => ['payment'], refresh: 1000,
          handler: () => ({ secret: ++reads }),
        }]),
      });
      const member = await open(router, { headers: { cookie: 'ada' } });
      streams.push(member);
      const stranger = await open(router);
      streams.push(stranger);
      await flush();
      vi.advanceTimersByTime(1000);
      await flush();
      expect(member.frames.at(-1)).toContain('"secret":2');
      expect(stranger.frames).toEqual(['Sign in']);
    } finally {
      await Promise.all(streams.map(stream => stream.reader.cancel()));
      vi.useRealTimers();
    }
  });

  it('a failed shared check keeps every reader and tries again', async () => {
    let reads = 0;
    await twoPeople(() => {
      const count = ++reads;
      if (count === 3) return new Response('down', { status: 503 });
      return { count };
    }, async ({ first, second, after }) => {
      await after(1000);
      expect(reads).toBe(3);
      expect([first.frames.length, second.frames.length]).toEqual([1, 1]);
      await after(1000);
      expect(reads).toBe(4);
      expect(first.frames.at(-1)).toContain('"count":4');
      expect(second.frames.at(-1)).toContain('"count":4');
    });
  });

  it('discards a shared check superseded by an invalidation and resumes once per interval', async () => {
    vi.useFakeTimers();
    const streams: Awaited<ReturnType<typeof open>>[] = [];
    const old = Promise.withResolvers<object>();
    try {
      let reads = 0;
      let amount = 0;
      let staleSignal: AbortSignal | undefined;
      const services = {};
      const router = createServerRouter({
        services,
        routes: createServerFunctionRoutes([{
          id: 'payment', path: '/_fn/payment', method: 'GET', parameters: [],
          live: () => ['payment'],
          refresh: 1000,
          handler({ request }) {
            if (++reads !== 3) return { amount };
            staleSignal = request.signal;
            return old.promise;
          },
        }]),
      });
      streams.push(await open(router), await open(router));
      await flush();
      vi.advanceTimersByTime(1000);
      await flush();
      expect(reads).toBe(3);

      amount = 1;
      liveHub(services).invalidate(['payment']);
      await flush();
      expect(staleSignal?.aborted).toBe(true);
      // The two equal readers share the read after the change, too.
      expect(reads).toBe(4);
      old.resolve({ amount: -1 });
      await flush();
      for (const stream of streams) {
        expect(stream.frames).toHaveLength(2);
        expect(stream.frames.at(-1)).toContain('"amount":1');
      }

      amount = 2;
      vi.advanceTimersByTime(1000);
      await flush();
      expect(reads).toBe(5);
      for (const stream of streams) expect(stream.frames.at(-1)).toContain('"amount":2');
    } finally {
      old.resolve({ amount: -1 });
      await Promise.all(streams.map(stream => stream.reader.cancel()));
      vi.useRealTimers();
    }
  });

  it('separates a reader whose state changed during a shared check', async () => {
    vi.useFakeTimers();
    const streams: Awaited<ReturnType<typeof open>>[] = [];
    const check = Promise.withResolvers<void>();
    try {
      const states: { owner: string }[] = [];
      let reads = 0;
      const router = createServerRouter({
        createState() {
          const state = { owner: 'first' };
          states.push(state);
          return state;
        },
        routes: createServerFunctionRoutes<{ owner: string }, unknown, object>([{
          id: 'payment', path: '/_fn/payment', method: 'GET', parameters: [],
          live: () => ['payment'],
          refresh: 1000,
          async handler({ state }) {
            const read = ++reads;
            if (read === 3) await check.promise;
            return { owner: state.owner, read };
          },
        }]),
      });
      streams.push(await open(router), await open(router));
      await flush();
      vi.advanceTimersByTime(1000);
      await flush();
      expect(reads).toBe(3);

      states[1]!.owner = 'second';
      check.resolve();
      await flush();
      expect(reads).toBe(4);
      expect(streams[0]!.frames.at(-1)).toContain('"owner":"first","read":3');
      expect(streams[1]!.frames.at(-1)).toContain('"owner":"second","read":4');
      expect(streams[1]!.frames).toHaveLength(2);
    } finally {
      check.resolve();
      await Promise.all(streams.map(stream => stream.reader.cancel()));
      vi.useRealTimers();
    }
  });
});

async function waitForFrame(frames: string[]) {
  for (let attempt = 0; attempt < 100 && frames.length === 0; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
}
