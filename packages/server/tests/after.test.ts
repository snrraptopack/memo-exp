/** Work after the response: `after()` (FINALIZE P4). */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { after, createDefine, serve } from '../src/index';
import { AFTER_WORK } from '../src/after';
import { createServerFunctionRoutes, type ServerRoute } from '../src/http-router';

const quiet = spyOn(console, 'error').mockImplementation(() => {});
afterEach(() => quiet.mockClear());

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const running = () => Reflect.get(globalThis, AFTER_WORK) as Set<Promise<void>> | undefined;

function application(log: string[]) {
  const app = serve({ define: createDefine() });
  app.get('/sync', () => {
    after(() => { log.push('work'); });
    log.push('handler');
    return { ok: true };
  });
  app.get('/later', async () => {
    await tick();
    after(async () => { await tick(20); log.push('slow'); });
    after(() => { log.push('quick'); });
    log.push('handler');
    return { ok: true };
  });
  app.get('/failing', () => {
    after(() => { throw new Error('mail server down'); });
    after(() => { log.push('other'); });
    return { ok: true };
  });
  app.get('/thrown', () => {
    after(() => { log.push('work'); });
    throw new Error('handler failed');
  });
  app.get('/state', ({ url }) => {
    after(() => { log.push(`work for ${url.pathname}`); });
    return { ok: true };
  });
  (app as unknown as { installServerFunctions(routes: readonly ServerRoute[]): void }).installServerFunctions(
    createServerFunctionRoutes([{
      id: 'order', path: '/_fn/order', method: 'POST', parameters: [{ name: 'item', optional: false }],
      handler: (_context, item) => {
        after(() => { log.push(`receipt for ${String(item)}`); });
        return 'ordered';
      },
    }]),
  );
  return app;
}

describe('after', () => {
  it('runs once the handler has answered, not before', async () => {
    const log: string[] = [];
    const response = await application(log).fetch(new Request('http://localhost/sync'));
    expect(log).toEqual(['handler']);
    expect(response.status).toBe(200);
    await tick(5);
    expect(log).toEqual(['handler', 'work']);
  });

  it('runs work asked for after the handler waited, side by side', async () => {
    const log: string[] = [];
    await application(log).fetch(new Request('http://localhost/later'));
    expect(log).toEqual(['handler']);
    await tick(5);
    expect(log).toEqual(['handler', 'quick']);
    await tick(40);
    expect(log).toEqual(['handler', 'quick', 'slow']);
  });

  it('runs from a server function', async () => {
    const log: string[] = [];
    const response = await application(log).fetch(new Request('http://localhost/_fn/order', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ item: 'tea' }),
    }));
    expect(await response.text()).toContain('ordered');
    await tick(5);
    expect(log).toEqual(['receipt for tea']);
  });

  it('logs a failure, and the rest still runs', async () => {
    const log: string[] = [];
    const response = await application(log).fetch(new Request('http://localhost/failing'));
    expect(response.status).toBe(200);
    await tick(5);
    expect(log).toEqual(['other']);
    expect(quiet.mock.calls.some(([message]) => String(message).includes('Work after the response failed'))).toBe(true);
  });

  it('runs after a handler that failed too', async () => {
    const log: string[] = [];
    expect((await application(log).fetch(new Request('http://localhost/thrown'))).status).toBe(500);
    await tick(5);
    expect(log).toEqual(['work']);
  });

  it('keeps a Worker running for it with waitUntil', async () => {
    const log: string[] = [];
    const kept: Promise<unknown>[] = [];
    const executionCtx = { waitUntil: (promise: Promise<unknown>) => { kept.push(promise); } };
    await application(log).fetch(new Request('http://localhost/state'), { platform: { executionCtx } });
    expect(kept).toHaveLength(1);
    await kept[0];
    expect(log).toEqual(['work for /state']);
  });

  it('is kept for a Bun or Node server\'s shutdown until it ends', async () => {
    const log: string[] = [];
    await application(log).fetch(new Request('http://localhost/later'));
    const pending = running();
    expect(pending?.size).toBeGreaterThan(0);
    await Promise.all([...pending!]);
    expect(log).toContain('slow');
    await tick();
    expect(running()?.size).toBe(0);
  });

  it('starts at once outside a request', async () => {
    const log: string[] = [];
    after(() => { log.push('job'); });
    expect(running()?.size).toBeGreaterThan(0);
    await tick(5);
    expect(log).toEqual(['job']);
  });
});
