/** Why a live read failed: the same reference in the browser and in the server's log. */
import { afterEach, expect, it, spyOn } from 'bun:test';
import { createServerFunctionRoutes, createServerRouter } from '../src/http-router';
import { liveErrorFields } from '../src/live';
import { error } from '../src/error';

const environment = process.env.NODE_ENV;
afterEach(() => {
  process.env.NODE_ENV = environment;
});

async function failedRead(handler: () => unknown) {
  const logged: string[] = [];
  const log = spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { logged.push(parts.map(String).join(' ')); });
  const router = createServerRouter({ routes: createServerFunctionRoutes([{
    id: 'orders', path: '/_fn/orders', method: 'GET', parameters: [], live: () => ['orders'], handler,
  }]) });
  const response = await router.fetch(new Request('https://app.test/_fn/orders', { headers: { 'x-mmd-stream': 'live' } }));
  const text = await response.text();
  log.mockRestore();
  const frame = JSON.parse(/data: (.*)/.exec(text)![1]!) as Record<string, unknown>;
  return { frame, logged };
}

it('tells the browser the reference of the line the server logged, and nothing private', async () => {
  process.env.NODE_ENV = 'production';
  const { frame, logged } = await failedRead(() => { throw new Error('password=hunter2 rejected by the database'); });
  expect(frame.message).toBe('Live query failed');
  expect(frame.reference).toMatch(/^[0-9a-f]{8}$/);
  expect(frame.cause).toBeUndefined();
  expect(JSON.stringify(frame)).not.toContain('hunter2');
  expect(logged.some(line => line.includes(`reference ${frame.reference}`) && line.includes('hunter2'))).toBe(true);
});

it('adds the failure itself in development', async () => {
  process.env.NODE_ENV = 'development';
  const { frame } = await failedRead(() => { throw new Error('orders table is missing'); });
  expect(frame.cause).toBe('orders table is missing');
  expect(frame.reference).toMatch(/^[0-9a-f]{8}$/);
});

it("leaves an error() as the function's own answer, with no reference", async () => {
  process.env.NODE_ENV = 'development';
  const { frame } = await failedRead(() => error({ message: 'No such order' }, { status: 404 }));
  expect(frame).toEqual({ message: 'No such order', status: 404, data: { message: 'No such order' } });
  // A thrown value that isn't an Error still gets a reference.
  expect(liveErrorFields('plain text')).toMatchObject({ message: 'Live query failed', cause: 'plain text' });
});
