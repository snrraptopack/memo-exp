import { describe, expect, expectTypeOf, it, vi } from 'bun:test';
import type { StandardSchemaV1 } from '@auwla/data';
import {
  createDefine,
  serve,
  type ServerFunctionArguments,
} from '../src';

describe('createDefine', () => {
  it('defines no-input operations and validates HTTP method ownership', async () => {
    const define = createDefine();
    const stories = define.function({ async get() { return ['story']; } });
    expect(stories.method).toBe('GET');
    expect(await stories.handler({
      request: new Request('https://app.test'), url: new URL('https://app.test'),
      params: {}, state: {}, services: {}, platform: undefined,
    })).toEqual(['story']);
    // @ts-expect-error Intentionally bypass the definition shape to verify runtime validation.
    expect(() => define.function({})).toThrow('exactly one HTTP method');
    // @ts-expect-error Intentionally invalid multi-method definition.
    expect(() => define.function({ async get() {}, async post() {} })).toThrow('exactly one HTTP method');
  });
  it('reads refresh as a duration on a live GET', () => {
    const define = createDefine();
    const live = (refresh: unknown) => define.function({
      async get() { return 1; },
      live: () => ['status'],
      refresh: refresh as '30s',
    });
    expect(live('30s').refresh).toBe(30_000);
    expect(live('1.5s').refresh).toBe(1500);
    expect(live('5m').refresh).toBe(300_000);
    for (const wrong of ['500ms', '0.5s', '30', 30, 'soon']) {
      expect(() => live(wrong)).toThrow("refresh takes a duration like '30s' or '5m'");
    }
    // The build reports this too (packages/compiler/src/server/functions.ts).
    expect(() => define.function({ async get() { return 1; }, refresh: '30s' })).toThrow('refresh needs a live key');
  });
  it('shares request state through middleware and handlers', async () => {
    interface State { requestId: string; user?: string }
    const define = createDefine<State>();
    const session = define.middleware(async ({ state }, next) => {
      state.user = 'Ada';
      return next();
    });
    const app = serve({
      define,
      state: () => ({ requestId: 'request-1' }),
    });
    app.get('/account', session, ({ state }) => ({ ...state }));

    await expect((await app.fetch(new Request('https://app.test/account'))).json())
      .resolves.toEqual({ requestId: 'request-1', user: 'Ada' });
  });

  it('resolves service dependencies once per application', async () => {
    interface Services {
      database: { name: string };
      mailer: { database: string };
    }
    const define = createDefine<Record<string, never>, unknown, Services>();
    const createDatabase = vi.fn(async () => ({ name: 'primary' }));
    const database = define.service('database', createDatabase);
    define.service('mailer', {
      dependencies: { database },
      create: ({ database }) => ({ database: database.name }),
    });
    const app = serve({ define });
    app.get('/services', ({ services }) => ({
      database: services.database.name,
      mailer: services.mailer.database,
    }));

    const responses = await Promise.all([
      app.fetch(new Request('https://app.test/services')),
      app.fetch(new Request('https://app.test/services')),
    ]);
    await expect(Promise.all(responses.map(response => response.json())))
      .resolves.toEqual([
        { database: 'primary', mailer: 'primary' },
        { database: 'primary', mailer: 'primary' },
      ]);
    expect(createDatabase).toHaveBeenCalledTimes(1);
  });

  it('retains targeted function middleware and the injected handler context', async () => {
    interface State { user?: string }
    const define = createDefine<State>();
    const authenticated = define.middleware(async ({ state }, next) => {
      state.user = 'Ada';
      return next();
    });
    const getUser = define.function({
      middleware: [authenticated],
      get: async ({ state }, id: number) => ({ id, user: state.user }),
    });

    expect(getUser.method).toBe('GET');
    expect(getUser.middleware).toEqual([authenticated]);
    await expect(getUser.handler({
      request: new Request('https://app.test'),
      url: new URL('https://app.test'),
      params: {},
      state: { user: 'Ada' },
      platform: undefined,
      services: {},
    }, 7)).resolves.toEqual({ id: 7, user: 'Ada' });
  });

  it('uses schema input for the client argument and schema output for the handler', () => {
    const define = createDefine();
    const input: StandardSchemaV1<{ id: string }, { id: number }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(value) {
          return { value: { id: Number((value as { id: string }).id) } };
        },
      },
    };
    const story = define.function({
      input,
      async get(_context, value) {
        expectTypeOf(value).toEqualTypeOf<{ id: number }>();
        return value.id;
      },
    });

    expectTypeOf<ServerFunctionArguments<typeof story>>()
      .toEqualTypeOf<readonly [input: { id: string }]>();
  });

  it('retries failed service startup and keeps application caches separate', async () => {
    const define = createDefine<Record<string, never>, unknown, { database: { generation: number } }>();
    let calls = 0;
    define.service('database', async () => {
      calls++;
      if (calls === 1) throw new Error('Database unavailable');
      return { generation: calls };
    });
    const app = serve({ define });
    app.get('/database', ({ services }) => services.database);
    const request = () => new Request('https://app.test/database');
    await expect(app.fetch(request())).rejects.toThrow('Database unavailable');
    expect(await (await app.fetch(request())).json()).toEqual({ generation: 2 });
    expect(await (await app.fetch(request())).json()).toEqual({ generation: 2 });

    const other = serve({ define });
    other.get('/database', ({ services }) => services.database);
    expect(await (await other.fetch(request())).json()).toEqual({ generation: 3 });
  });

  it('replaces a service and invalidates dependents during development HMR', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      interface Services {
        database: { version: number };
        chatDb: { fromDb: number };
        metrics: { id: number };
      }
      const define = createDefine<Record<string, never>, unknown, Services>();
      let metricsCreations = 0;
      const database = define.service('database', () => ({ version: 1 }));
      define.service('chatDb', {
        dependencies: { database },
        create: ({ database }) => ({ fromDb: database.version }),
      });
      define.service('metrics', () => ({ id: ++metricsCreations }));

      const app = serve({ define });
      app.get('/state', ({ services }) => ({
        database: services.database.version,
        chatDb: services.chatDb.fromDb,
        metrics: services.metrics.id,
      }));

      await expect((await app.fetch(new Request('https://app.test/state'))).json())
        .resolves.toEqual({ database: 1, chatDb: 1, metrics: 1 });

      // Simulate Vite SSR HMR re-evaluating server/services/database.ts.
      define.service('database', () => ({ version: 2 }));

      await expect((await app.fetch(new Request('https://app.test/state'))).json())
        .resolves.toEqual({ database: 2, chatDb: 2, metrics: 1 });
      expect(metricsCreations).toBe(1);
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
  });

  it('still rejects duplicate service registration outside development', () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const define = createDefine();
      define.service('database', () => ({ ok: true }));
      expect(() => define.service('database', () => ({ ok: false })))
        .toThrow("service 'database' is already defined");
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
  });

  it('logs an actionable error when a Cloudflare WebSocket binding is missing', async () => {
    const { forwardCloudflareSocket } = await import('../src/websocket/ws-cloudflare');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await forwardCloudflareSocket(
        new Request('https://app.test/_fn/chat/joinRoom'),
        {},
        'AUWLA_WEBSOCKETS',
      );
      expect(response.status).toBe(503);
      expect(await response.text()).toContain("Missing WebSocket Durable Object binding 'AUWLA_WEBSOCKETS'");
      expect(spy).toHaveBeenCalledTimes(1);
      expect(String(spy.mock.calls[0]?.[0])).toContain('AUWLA_WEBSOCKETS');
      expect(String(spy.mock.calls[0]?.[0])).toContain('/_fn/chat/joinRoom');
    } finally {
      spy.mockRestore();
    }
  });

  it('decodes File and Blob arguments from multipart server-function calls for both positional and schema handlers', async () => {
    const { serverFunctionRequest } = await import('@auwla/data/internal');
    const { createServerFunctionRoutes } = await import('../src/server-function-routes');
    const { integrateApplication } = await import('../src/integration');

    const define = createDefine();
    const uploadVoice = define.function({
      async post(_context, roomId: string, durationMs: number, clip: Blob) {
        return {
          roomId,
          durationMs,
          text: await clip.text(),
          type: clip.type,
        };
      },
    });
    const schema: StandardSchemaV1<{ caption: string; files: File[] }, { caption: string; files: File[] }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(value) {
          const v = value as { caption?: unknown; files?: unknown };
          if (typeof v?.caption !== 'string' || !Array.isArray(v.files) || !v.files.every(f => f instanceof Blob)) {
            return { issues: [{ message: 'Invalid files payload' }] };
          }
          return { value: v as { caption: string; files: File[] } };
        },
      },
    };
    const sendAttachments = define.function({
      input: schema,
      async post(_context, input) {
        return {
          caption: input.caption,
          files: await Promise.all(input.files.map(async file => ({
            name: file.name,
            body: await file.text(),
          }))),
        };
      },
    });

    const app = integrateApplication(serve({ define }), {
      routes: createServerFunctionRoutes([
        {
          id: 'media:uploadVoice',
          path: '/_fn/media/uploadVoice',
          method: 'POST',
          parameters: [
            { name: 'roomId', optional: false },
            { name: 'durationMs', optional: false },
            { name: 'clip', optional: false },
          ],
          handler: uploadVoice.handler as never,
        },
        {
          id: 'media:sendAttachments',
          path: '/_fn/media/sendAttachments',
          method: 'POST',
          schemaInput: true,
          input: schema,
          parameters: [{ name: 'input', optional: false }],
          handler: sendAttachments.handler as never,
        },
      ]),
    });

    const clip = new Blob(['voice-bytes'], { type: 'audio/webm' });
    const voiceInit = serverFunctionRequest('POST', { roomId: 'r1', durationMs: 2500, clip });
    const voiceResponse = await app.fetch(new Request('https://app.test/_fn/media/uploadVoice', {
      method: voiceInit.method,
      headers: { ...voiceInit.headers, origin: 'https://app.test' },
      body: voiceInit.body as BodyInit,
    }));
    expect(voiceResponse.status).toBe(200);
    await expect(voiceResponse.json()).resolves.toEqual({
      roomId: 'r1',
      durationMs: 2500,
      text: 'voice-bytes',
      type: 'audio/webm',
    });

    const fileA = new File(['hello'], 'a.txt', { type: 'text/plain' });
    const fileB = new File(['world'], 'b.txt', { type: 'text/plain' });
    const attachInit = serverFunctionRequest('POST', { caption: 'Two files', files: [fileA, fileB] }, true);
    const attachResponse = await app.fetch(new Request('https://app.test/_fn/media/sendAttachments', {
      method: attachInit.method,
      headers: { ...attachInit.headers, origin: 'https://app.test' },
      body: attachInit.body as BodyInit,
    }));
    expect(attachResponse.status).toBe(200);
    await expect(attachResponse.json()).resolves.toEqual({
      caption: 'Two files',
      files: [
        { name: 'a.txt', body: 'hello' },
        { name: 'b.txt', body: 'world' },
      ],
    });

    // Missing binary part returns 400.
    const broken = new FormData();
    broken.append('__aw_json', JSON.stringify({ roomId: 'r1', durationMs: 1, clip: { __aw_f: 0 } }));
    const brokenResponse = await app.fetch(new Request('https://app.test/_fn/media/uploadVoice', {
      method: 'POST',
      headers: { 'x-aw-multipart': '1', origin: 'https://app.test' },
      body: broken,
    }));
    expect(brokenResponse.status).toBe(400);

    // Ordinary JSON objects that happen to share marker shapes (`{ __aw_f: 1 }`, `{ __aw_f: 0 }`,
    // `{ __aw_f, __aw_t }`, `{ __aw_e }`, an own `__proto__` key, or a Blob nested under key `__aw_f`)
    // round-trip cleanly alongside real file attachments without being misinterpreted or dropped.
    const echoMeta = define.function({
      async post(_context, payload: Record<string, unknown>) {
        const blob = payload.blob as Blob;
        const nestedHolder = payload.nestedBlob as { __aw_f: Blob };
        const withProto = payload.withProto as Record<string, unknown>;
        return {
          blobText: await blob.text(),
          nestedBlobText: await nestedHolder.__aw_f.text(),
          fakeIndex1: payload.fakeIndex1,
          fakeIndex0: payload.fakeIndex0,
          fakeTyped: payload.fakeTyped,
          literalEscape: payload.literalEscape,
          hasOwnProto: Object.hasOwn(withProto, '__proto__'),
          protoValue: Object.getOwnPropertyDescriptor(withProto, '__proto__')?.value,
          otherKey: withProto.ok,
        };
      },
    });
    const metaApp = integrateApplication(serve({ define }), {
      routes: createServerFunctionRoutes([
        {
          id: 'media:echoMeta',
          path: '/_fn/media/echoMeta',
          method: 'POST',
          parameters: [{ name: 'payload', optional: false }],
          handler: echoMeta.handler as never,
        },
      ]),
    });
    const withProto = JSON.parse('{"__proto__":{"role":"admin"},"ok":true}') as Record<string, unknown>;
    const metaInit = serverFunctionRequest('POST', {
      payload: {
        blob: new Blob(['primary'], { type: 'text/plain' }),
        nestedBlob: { __aw_f: new Blob(['nested'], { type: 'text/plain' }) },
        fakeIndex1: { __aw_f: 1 },
        fakeIndex0: { __aw_f: 0 },
        fakeTyped: { __aw_f: 0, __aw_t: 'application/octet-stream' },
        literalEscape: { __aw_e: { __aw_f: 99 } },
        withProto,
      },
    });
    const metaRes = await metaApp.fetch(new Request('https://app.test/_fn/media/echoMeta', {
      method: metaInit.method,
      headers: { ...metaInit.headers, origin: 'https://app.test' },
      body: metaInit.body as BodyInit,
    }));
    expect(metaRes.status).toBe(200);
    await expect(metaRes.json()).resolves.toEqual({
      blobText: 'primary',
      nestedBlobText: 'nested',
      fakeIndex1: { __aw_f: 1 },
      fakeIndex0: { __aw_f: 0 },
      fakeTyped: { __aw_f: 0, __aw_t: 'application/octet-stream' },
      literalEscape: { __aw_e: { __aw_f: 99 } },
      hasOwnProto: true,
      protoValue: { role: 'admin' },
      otherKey: true,
    });

    // A Blob deeper than the nesting limit throws explicitly rather than falling back to JSON and
    // silently losing its bytes.
    let deep: Record<string, unknown> = { leaf: new Blob(['deep-bytes'], { type: 'text/plain' }) };
    for (let i = 0; i < 36; i++) deep = { next: deep };
    expect(() => serverFunctionRequest('POST', { payload: deep })).toThrow(RangeError);
  });

  it('mounts an auth handler with app.auth() across methods and rejects invalid base paths', async () => {
    const define = createDefine();
    const app = serve({ define });
    app.auth({
      basePath: '/custom-auth/',
      handle(ctx) {
        if (ctx.url.pathname === '/custom-auth/oauth/github') {
          return Response.json({ method: ctx.request.method, path: ctx.url.pathname });
        }
        if (ctx.url.pathname === '/custom-auth') {
          return Response.json({ root: true });
        }
        return null;
      },
    });

    const getRes = await app.fetch(new Request('https://app.test/custom-auth/oauth/github'));
    expect(getRes.status).toBe(200);
    await expect(getRes.json()).resolves.toEqual({ method: 'GET', path: '/custom-auth/oauth/github' });

    const postRes = await app.fetch(new Request('https://app.test/custom-auth', { method: 'POST' }));
    expect(postRes.status).toBe(200);
    await expect(postRes.json()).resolves.toEqual({ root: true });

    const missRes = await app.fetch(new Request('https://app.test/custom-auth/unknown'));
    expect(missRes.status).toBe(404);
    await expect(missRes.json()).resolves.toEqual({ message: 'Not found.' });

    expect(() => app.auth({ basePath: '/', handle: () => null })).toThrow(TypeError);
    expect(() => app.auth({ basePath: '/api/*', handle: () => null })).toThrow(TypeError);
  });
});
