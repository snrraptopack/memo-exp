import { waitFor, type FetchStub } from '../../../test-support/helpers';
import { describe, expect, expectTypeOf, it, vi } from 'bun:test';
import { RequestError } from '../src';
import { createDataRuntime } from '../src/client';
import {
  disposeFetchResource,
  fetchResourceIsFiniteStream,
  fetchResourceUpdates,
  isFetchResource,
} from '../src/resource';
import { isReadResource, readResourceOperationId, readResourceSnapshot } from '../src/read-resource';
import { isModuleSourceRef } from '../src/transparent-module';
import { isResolvedSource, readOrTrackSourceValue, tryResolvedValueSnapshot } from '../src/transparent';
import { decodeResponse } from '../src/request-exec';
import type {
  FetchResource,
  StandardSchemaV1,
} from '../src';

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function settled<T>(resource: FetchResource<T>): Promise<void> {
  await waitFor(() => {
    expect(resource.pending).toBe(false);
    expect(['success', 'error']).toContain(resource.status);
  });
}

describe('$fetch', () => {
  it('restores parameterized function GETs without another fetch or exposing arguments', async () => {
    const server = createDataRuntime({
      baseURL: 'https://app.test/',
      fetch: (async () => json({ id: 42, createdAt: '2026-10-02T12:00:00.000Z' })) as FetchStub,
    });
    const source = server.$fetch('/_fn/stories/story', { query: { id: 42, label: 'private-query-value' } });
    await settled(source);
    const payload = JSON.parse(JSON.stringify(server.serializeState()));
    expect(payload.sources).toHaveLength(1);
    expect(JSON.stringify(payload)).not.toContain('private-query-value');
    const fetcher = vi.fn(async () => json({ id: 43 }));
    const client = createDataRuntime({ fetch: fetcher as FetchStub });
    client.restoreState(payload);
    const adopted = client.$fetch('/_fn/stories/story', { query: { label: 'private-query-value', id: 42 } });
    expect(adopted.data).toEqual({ id: 42, createdAt: '2026-10-02T12:00:00.000Z' });
    expect(fetcher).not.toHaveBeenCalled();
    const different = client.$fetch('/_fn/stories/story', { query: { id: 43, label: 'private-query-value' } });
    await settled(different);
    expect(fetcher).toHaveBeenCalledTimes(1);
    server.clear();
    client.clear();
  });
  it('loads and decodes JSON into an honest resource state', async () => {
    const fetcher = vi.fn(async () => json([{ id: '1', name: 'Ada' }]));
    const client = createDataRuntime({ fetch: fetcher as FetchStub });

    const users = client.$fetch<{ id: string; name: string }[]>('/api/users');
    expect(users.status).toBe('pending');
    expect(users.pending).toBe(true);

    await settled(users);
    expect(users.status).toBe('success');
    expect(users.data).toEqual([{ id: '1', name: 'Ada' }]);
    expect(users.error).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('fails a request the network could not carry with the same message on every platform', async () => {
    // "Failed to fetch", "Load failed", "fetch failed": each platform has its own words. Shown in
    // an error policy, they would differ per browser and between the server and the client.
    for (const cause of [new TypeError('Failed to fetch'), new Error('Unable to connect')]) {
      const client = createDataRuntime({ fetch: (async () => { throw cause; }) as FetchStub });
      const users = client.$fetch('/api/users');
      await settled(users);
      expect(users.status).toBe('error');
      expect(users.error).toBeInstanceOf(RequestError);
      expect(users.error).toMatchObject({ kind: 'network', message: 'Network request failed', cause });
    }
  });

  it('shares a pending request and resolved data between active resources', async () => {
    let resolve!: (response: Response) => void;
    const response = new Promise<Response>(done => { resolve = done; });
    const fetcher = vi.fn(() => response);
    const client = createDataRuntime({ fetch: fetcher as FetchStub });

    const first = client.$fetch<string[]>('/api/users');
    const second = client.$fetch<string[]>('/api/users');
    expect(fetcher).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    resolve(json(['Ada']));
    await settled(first);
    await settled(second);

    const third = client.$fetch<string[]>('/api/users');
    expect(third.data).toEqual(['Ada']);
    expect(third.pending).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);

    disposeFetchResource(first);
    disposeFetchResource(second);
    disposeFetchResource(third);

    const afterUnmount = client.$fetch<string[]>('/api/users');
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    disposeFetchResource(afterUnmount);
  });

  it('normalizes query identity before sharing', async () => {
    const fetcher = vi.fn(async () => json(['Ada']));
    const client = createDataRuntime({ fetch: fetcher as FetchStub });

    const first = client.$fetch<string[]>('/api/users', {
      query: { search: 'Ada', page: 1 },
    });
    const second = client.$fetch<string[]>('/api/users?page=1', {
      query: { search: 'Ada' },
    });
    await settled(first);
    await settled(second);

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      '/api/users?page=1&search=Ada',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('sends method-aware JSON bodies through the colorless resource path', async () => {
    const calls: RequestInit[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(init ?? {});
      return json({ votes: 43 });
    });
    const client = createDataRuntime({ fetch: fetcher as FetchStub });
    const input = { id: 1 };

    const vote = client.$fetch<{ votes: number }>('/api/vote', {
      method: 'POST',
      body: input,
    });
    input.id = 2;

    await settled(vote);
    expect(vote.data).toEqual({ votes: 43 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.body).toBe('{"id":1}');
    expect(new Headers(calls[0]?.headers).get('content-type'))
      .toBe('application/json');
  });

  it('does not cache non-GET requests unless caching is explicit', async () => {
    const fetcher = vi.fn(async () => json({ ok: true }));
    const client = createDataRuntime({ fetch: fetcher as FetchStub });

    const first = client.$fetch('/api/vote', {
      method: 'POST',
      body: { id: 1 },
    });
    const second = client.$fetch('/api/vote', {
      method: 'POST',
      body: { id: 1 },
    });
    await settled(first);
    await settled(second);

    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('uses method and body in explicitly cached request identity', async () => {
    const fetcher = vi.fn(async () => json({ ok: true }));
    const client = createDataRuntime({ fetch: fetcher as FetchStub });
    const cache = { scope: 'app' as const };

    const first = client.$fetch('/api/value', {
      method: 'POST',
      body: { id: 1 },
      cache,
    });
    const shared = client.$fetch('/api/value', {
      method: 'POST',
      body: { id: 1 },
      cache,
    });
    const otherBody = client.$fetch('/api/value', {
      method: 'POST',
      body: { id: 2 },
      cache,
    });
    const otherMethod = client.$fetch('/api/value', {
      method: 'PUT',
      body: { id: 1 },
      cache,
    });
    await Promise.all([
      settled(first),
      settled(shared),
      settled(otherBody),
      settled(otherMethod),
    ]);

    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('does not let an explicit key erase non-GET body identity', async () => {
    const fetcher = vi.fn(async () => json({ ok: true }));
    const client = createDataRuntime({ fetch: fetcher as FetchStub });
    const options = {
      method: 'POST' as const,
      key: 'vote',
      cache: { scope: 'app' as const },
    };

    const first = client.$fetch('/api/vote', {
      ...options,
      body: { id: 1 },
    });
    const shared = client.$fetch('/api/vote', {
      ...options,
      body: { id: 1 },
    });
    const other = client.$fetch('/api/vote', {
      ...options,
      body: { id: 2 },
    });
    await Promise.all([settled(first), settled(shared), settled(other)]);

    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not transfer request bodies without an explicit public identity', async () => {
    const fetcher = vi.fn(async () => json({ ok: true }));
    const client = createDataRuntime({ fetch: fetcher as FetchStub });
    const largeValue = 'x'.repeat(1024 * 1024);
    const request = client.$fetch('/api/upload', {
      method: 'POST',
      body: { largeValue },
    });

    await settled(request);
    expect(client.serializeState().sources).toHaveLength(0);
  });

  it('omits private or application-keyed requests from SSR transfer', async () => {
    const client = createDataRuntime({
      fetch: (async () => json({ ok: true })) as FetchStub,
    });
    const requests = [
      client.$fetch('/api/search', { query: { token: 'private' } }),
      client.$fetch('/api/private', {
        headers: { authorization: 'Bearer private' },
      }),
      client.$fetch('/api/write', {
        method: 'POST',
        body: { value: 'private' },
      }),
      client.$fetch('/api/keyed', { key: 'session-specific' }),
    ];

    await Promise.all(requests.map(settled));
    expect(client.serializeState().sources).toHaveLength(0);
  });

  it('does not transfer values changed by JSON serialization', async () => {
    const schema: StandardSchemaV1<unknown, { created: Date }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate() {
          return { value: { created: new Date('2026-01-01T00:00:00.000Z') } };
        },
      },
    };
    const client = createDataRuntime({
      fetch: (async () => json({ created: '2026-01-01' })) as FetchStub,
    });
    const request = client.$fetch('/api/date', { validate: schema });
    await settled(request);

    expect(request.data?.created).toBeInstanceOf(Date);
    expect(client.serializeState().sources).toHaveLength(0);
  });

  it('rejects restored data when the schema contract changes', async () => {
    const serverSchema: StandardSchemaV1 = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(value) {
          return { value };
        },
      },
    };
    const clientSchema: StandardSchemaV1 = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(input) {
          return { value: input };
        },
      },
    };
    const server = createDataRuntime({
      fetch: (async () => json({ value: 'server' })) as FetchStub,
    });
    const serverRequest = server.$fetch('/api/value', {
      validate: serverSchema,
    });
    await settled(serverRequest);

    const fetcher = vi.fn(async () => json({ value: 'client' }));
    const client = createDataRuntime({ fetch: fetcher as FetchStub });
    client.restoreState(server.serializeState());
    const clientRequest = client.$fetch('/api/value', {
      validate: clientSchema,
    });
    await settled(clientRequest);

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(clientRequest.data).toEqual({ value: 'client' });
  });

  it('does not cache HEAD or OPTIONS requests by default', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    const client = createDataRuntime({ fetch: fetcher as FetchStub });

    const requests = [
      client.$fetch('/api/status', { method: 'HEAD' }),
      client.$fetch('/api/status', { method: 'HEAD' }),
      client.$fetch('/api/status', { method: 'OPTIONS' }),
      client.$fetch('/api/status', { method: 'OPTIONS' }),
    ];
    await Promise.all(requests.map(settled));

    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('rejects bodies on GET and HEAD requests', () => {
    const client = createDataRuntime({
      fetch: (async () => json({ ok: true })) as FetchStub,
    });

    expect(() => client.$fetch('/api/read', { body: { id: 1 } }))
      .toThrow('$fetch GET requests cannot include a body');
    expect(() => client.$fetch('/api/read', {
      method: 'HEAD',
      body: { id: 1 },
    })).toThrow('$fetch HEAD requests cannot include a body');
  });

  it('retains application cache after the last active resource is disposed', async () => {
    const fetcher = vi.fn(async () => json(['Ada']));
    const client = createDataRuntime({ fetch: fetcher as FetchStub });
    const cache = { scope: 'app' as const };

    const first = client.$fetch<string[]>('/api/users', { cache });
    await settled(first);
    disposeFetchResource(first);

    const later = client.$fetch<string[]>('/api/users', { cache });
    expect(later.data).toEqual(['Ada']);
    expect(later.pending).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('infers and checks output from an optional Standard Schema validator', async () => {
    interface User { id: string; }
    const schema: StandardSchemaV1<unknown, User[]> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(value) {
          return Array.isArray(value) && value.every(
            item => typeof item === 'object' && item !== null && 'id' in item,
          )
            ? { value: value as User[] }
            : { issues: [{ message: 'Expected users' }] };
        },
      },
    };
    const fetcher = vi.fn(async () => json([{ id: '1' }]));
    const client = createDataRuntime({ fetch: fetcher as FetchStub });

    const users = client.$fetch('/external/users', { validate: schema });
    expectTypeOf(users.data).toEqualTypeOf<User[] | undefined>();
    await settled(users);
    expect(users.data).toEqual([{ id: '1' }]);
  });

  it('keeps invalid external data out of the resource', async () => {
    const schema: StandardSchemaV1<unknown, string[]> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: () => ({ issues: [{ message: 'Expected strings' }] }),
      },
    };
    const client = createDataRuntime({
      fetch: (async () => json([123])) as FetchStub,
    });
    const users = client.$fetch('/external/users', { validate: schema });

    await settled(users);
    expect(users.status).toBe('error');
    expect(users.data).toBeUndefined();
    expect(users.error).toBeInstanceOf(RequestError);
    expect(users.error?.kind).toBe('validation');
  });

  it('supports detached refresh, abort, update, and mutate methods on both $fetch and $read', async () => {
    let fetchCount = 0;
    const client = createDataRuntime({
      fetch: (async () => json({ count: ++fetchCount, items: ['a'] })) as FetchStub,
    });

    const fetched = client.$fetch<{ count: number; items: string[] }>('/api/detached');
    await settled(fetched);
    const { refresh: fetchRefresh, abort: fetchAbort, update: fetchUpdate, mutate: fetchMutate } = fetched;
    expect(fetchRefresh).toBe(fetched.refresh);
    fetchUpdate(current => ({ count: (current?.count ?? 0) + 10, items: [...(current?.items ?? [])] }));
    expect(fetched.data?.count).toBe(11);
    fetchMutate(current => { current?.items.push('b'); });
    expect(fetched.data?.items).toEqual(['a', 'b']);
    await fetchRefresh();
    expect(fetched.data?.count).toBe(2);
    fetchAbort();
    expect(fetched.pending).toBe(false);

    let readCount = 0;
    const read = client.$read(
      Promise.resolve({ count: ++readCount, items: ['x'] }),
      () => Promise.resolve({ count: ++readCount, items: ['y'] }),
    );
    await settled(read);
    const { refresh: readRefresh, abort: readAbort, update: readUpdate, mutate: readMutate } = read;
    expect(readRefresh).toBe(read.refresh);
    readUpdate(current => ({ count: (current?.count ?? 0) + 20, items: [...(current?.items ?? [])] }));
    expect(read.data?.count).toBe(21);
    readMutate(current => { current?.items.push('z'); });
    expect(read.data?.items).toEqual(['x', 'z']);
    await readRefresh();
    expect(read.data?.count).toBe(2);
    expect(() => readAbort()).not.toThrow();

    disposeFetchResource(fetched);
    client.clear();
  });

  it('identifies resources via WeakMap without invoking a Proxy getPrototypeOf trap', () => {
    const hostile = new Proxy({}, {
      getPrototypeOf() {
        throw new Error('getPrototypeOf trap should not run');
      },
    });
    expect(() => isFetchResource(hostile)).not.toThrow();
    expect(isFetchResource(hostile)).toBe(false);
    expect(() => isReadResource(hostile)).not.toThrow();
    expect(isReadResource(hostile)).toBe(false);
    expect(() => fetchResourceUpdates(hostile)).not.toThrow();
    expect(fetchResourceUpdates(hostile)).toEqual([]);
    expect(() => fetchResourceIsFiniteStream(hostile)).not.toThrow();
    expect(fetchResourceIsFiniteStream(hostile)).toBe(false);
  });

  it('hides internal controller state and serializes snapshot fields via toJSON()', async () => {
    const client = createDataRuntime({
      fetch: (async () => json({ name: 'Ada' })) as FetchStub,
    });
    const fetched = client.$fetch<{ name: string }>('/api/private-check');
    const read = client.$read(Promise.resolve({ name: 'Grace' }));
    await settled(fetched);
    await settled(read);

    expect(Object.getOwnPropertySymbols(fetched)).toEqual([]);
    expect(Object.getOwnPropertySymbols(read)).toEqual([]);
    expect(Object.getOwnPropertySymbols({ ...fetched })).toEqual([]);
    expect(Object.getOwnPropertySymbols({ ...read })).toEqual([]);
    expect(JSON.parse(JSON.stringify(fetched))).toEqual({
      data: { name: 'Ada' },
      error: null,
      status: 'success',
      pending: false,
      refreshing: false,
    });
    expect(JSON.parse(JSON.stringify(read))).toEqual({
      data: { name: 'Grace' },
      error: null,
      status: 'success',
      pending: false,
      refreshing: false,
    });

    disposeFetchResource(fetched);
    client.clear();
  });

  it('preserves frozen snapshots, lazy unique operationIds, custom thenables, and rejection semantics on $read', async () => {
    const client = createDataRuntime();
    let rejectFirst!: (reason: unknown) => void;
    const firstPromise = new Promise<number>((_resolve, reject) => { rejectFirst = reject; });
    let attempt = 0;
    const read = client.$read<number>(firstPromise, () => {
      attempt++;
      if (attempt === 1) return Promise.reject(new Error('replay failed'));
      // Custom non-Promise thenable
      return {
        then(onFulfilled) {
          return Promise.resolve(onFulfilled ? onFulfilled(99) : (99 as never));
        },
      };
    });

    const pendingSnap = readResourceSnapshot(read);
    expect(Object.isFrozen(pendingSnap)).toBe(true);
    expect(pendingSnap).toEqual({
      data: undefined,
      error: null,
      status: 'pending',
      pending: true,
      refreshing: false,
    });
    const firstOpId = readResourceOperationId(read);
    expect(firstOpId).toMatch(/^read-\d+$/);
    expect(readResourceOperationId(read)).toBe(firstOpId);

    rejectFirst(new Error('initial boom'));
    await settled(read);
    expect(read.status).toBe('error');
    expect(read.error).toBeInstanceOf(RequestError);
    expect(read.error?.message).toBe('initial boom');
    expect(Object.isFrozen(readResourceSnapshot(read))).toBe(true);

    // refresh() must still reject for callers awaiting it, and rotate operationId
    await expect(read.refresh()).rejects.toMatchObject({ message: 'replay failed' });
    const secondOpId = readResourceOperationId(read);
    expect(secondOpId).not.toBe(firstOpId);

    // Custom non-Promise thenable resolves cleanly
    await expect(read.refresh()).resolves.toBe(99);
    expect(read.status).toBe('success');
    expect(read.data).toBe(99);
    expect(Object.isFrozen(readResourceSnapshot(read))).toBe(true);

    // Synchronous thenable claiming `constructor: Promise` must not fail or run before `work` initializes
    const spoofedThenable = {
      constructor: Promise,
      then(resolve: (value: number) => void) {
        resolve(42);
      },
    } as unknown as PromiseLike<number>;
    const spoofed = client.$read<number>(spoofedThenable);
    await settled(spoofed);
    expect(spoofed.status).toBe('success');
    expect(spoofed.data).toBe(42);

    // Thenable with throwing `constructor` getter must not have `.constructor` probed
    const throwingCtorThenable = {
      get constructor() {
        throw new Error('constructor getter should not run');
      },
      then(resolve: (value: number) => void) {
        resolve(7);
      },
    } as unknown as PromiseLike<number>;
    const guarded = client.$read<number>(throwingCtorThenable);
    await settled(guarded);
    expect(guarded.status).toBe('success');
    expect(guarded.data).toBe(7);

    client.clear();
  });

  it('never invokes Proxy get or getPrototypeOf traps during module/source lookups', () => {
    const hostile = new Proxy({}, {
      get() {
        throw new Error('get trap should not run');
      },
      getPrototypeOf() {
        throw new Error('getPrototypeOf trap should not run');
      },
    });
    expect(() => isModuleSourceRef(hostile)).not.toThrow();
    expect(isModuleSourceRef(hostile)).toBe(false);
    expect(() => isResolvedSource(hostile)).not.toThrow();
    expect(isResolvedSource(hostile)).toBe(false);
    expect(() => tryResolvedValueSnapshot(hostile)).not.toThrow();
    expect(tryResolvedValueSnapshot(hostile)).toBeUndefined();
    expect(() => readOrTrackSourceValue(hostile)).not.toThrow();
    expect(readOrTrackSourceValue(hostile)).toBe(hostile);
  });

  it('handles falsy values, synchronous throws, AbortError, and async rejections in decodeResponse fast path', async () => {
    const okJson = new Response('null', { status: 200, headers: { 'content-type': 'application/json' } });
    expect(decodeResponse(okJson, undefined, () => null)).toBeNull();
    expect(decodeResponse(okJson, undefined, () => false)).toBe(false);
    expect(decodeResponse(okJson, undefined, () => 0)).toBe(0);
    expect(decodeResponse(okJson, undefined, () => '')).toBe('');

    await expect(
      decodeResponse(okJson, undefined, () => { throw new SyntaxError('bad json'); }) as Promise<unknown>,
    ).rejects.toMatchObject({ kind: 'decode', status: 200 });

    const abortError = new DOMException('aborted', 'AbortError');
    await expect(
      decodeResponse(okJson, undefined, () => { throw abortError; }) as Promise<unknown>,
    ).rejects.toBe(abortError);

    await expect(
      decodeResponse(okJson, undefined, () => Promise.reject(new SyntaxError('async bad json'))) as Promise<unknown>,
    ).rejects.toMatchObject({ kind: 'decode', status: 200 });

    const noContent = new Response(null, { status: 204, headers: { 'content-type': 'application/json' } });
    await expect(decodeResponse(noContent, undefined, () => ({ shouldNotRun: true })) as Promise<unknown>).resolves.toBeUndefined();
  });

  it('preserves headers and abort signal when custom fetch spreads { ...init }', async () => {
    const seen: { auth: string | null; signal: AbortSignal | undefined } = {
      auth: null,
      signal: undefined,
    };
    let resolvePending!: (response: Response) => void;
    const client = createDataRuntime({
      fetch: ((_url: RequestInfo | URL, init?: RequestInit) => {
        const copied = { ...init, credentials: 'include' as const };
        seen.auth = new Headers(copied.headers).get('authorization');
        seen.signal = copied.signal ?? undefined;
        return new Promise<Response>((resolve, reject) => {
          resolvePending = resolve;
          copied.signal?.addEventListener('abort', () => reject(copied.signal?.reason ?? new DOMException('Aborted', 'AbortError')));
        });
      }) as FetchStub,
    });

    const resource = client.$fetch('/api/me', {
      headers: { authorization: 'Bearer secret' },
    });
    expect(seen.auth).toBe('Bearer secret');
    expect(seen.signal).toBeDefined();
    expect(seen.signal?.aborted).toBe(false);

    resource.abort();
    expect(seen.signal?.aborted).toBe(true);
    resolvePending(json({ ok: true }));
    client.clear();
  });

  it('percent-encodes scientific notation numbers in single-parameter queries like URLSearchParams', async () => {
    const requested: string[] = [];
    const client = createDataRuntime({
      fetch: (async (url: RequestInfo | URL) => {
        requested.push(String(url));
        return json({ ok: true });
      }) as FetchStub,
    });

    const large = client.$fetch('/x', { query: { n: 1e21 } });
    const small = client.$fetch('/x', { query: { n: 1e-7 } });
    const plain = client.$fetch('/x', { query: { n: 42 } });
    await Promise.all([settled(large), settled(small), settled(plain)]);

    expect(requested).toEqual([
      '/x?n=1e%2B21',
      '/x?n=1e-7',
      '/x?n=42',
    ]);
    client.clear();
  });
});
