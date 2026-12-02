/** How long a request may take to be answered: `serve({ requestTimeout })` (FINALIZE P3). */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { createDefine, serve } from '../src/index';
import { DEFAULT_REQUEST_TIMEOUT, resolveRequestTimeout } from '../src/request-timeout';

const quiet = spyOn(console, 'warn').mockImplementation(() => {});
afterEach(() => quiet.mockClear());

function application(requestTimeout?: number) {
  const app = serve({ define: createDefine(), ...(requestTimeout === undefined ? {} : { requestTimeout }) });
  let release = (): void => {};
  app.get('/never', () => new Promise<Response>(() => {}));
  app.get('/late', () => new Promise<Response>((resolve) => {
    release = () => resolve(new Response('late'));
  }));
  app.get('/quick', () => new Response('quick'));
  app.get('/stream', () => {
    let tick = 0;
    return new Response(new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 30));
        controller.enqueue(new TextEncoder().encode(String(tick++)));
        if (tick === 4) controller.close();
      },
    }));
  });
  return { app, release: () => release() };
}

describe('requestTimeout', () => {
  it('answers 504 when a handler does not answer in time', async () => {
    const { app } = application(50);
    const response = await app.fetch(new Request('http://localhost/never'));
    expect(response.status).toBe(504);
    expect(await response.json()).toEqual({ error: 'request_timeout', message: 'The server took too long to answer. Try again.' });
    const warning = String(quiet.mock.calls[0]?.[0]).split('\n');
    expect(warning[0]).toBe('auwla: warning: GET /never took longer than 50 ms, so it was answered 504');
    expect(warning[2]).toStartWith('Why: ');
    expect(warning[3]).toStartWith('Fix: ');
    expect(warning.at(-1)).toBe('[AW-W009] docs-next/reference/errors.md#aw-w009');
  });

  it('throws away an answer that comes after the limit', async () => {
    const { app, release } = application(30);
    const response = await app.fetch(new Request('http://localhost/late'));
    expect(response.status).toBe(504);
    release();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(response.status).toBe(504);
  });

  it('bounds the start of the answer, not its body', async () => {
    const { app } = application(50);
    // The body takes about 120 ms, more than the limit; it started at once.
    const response = await app.fetch(new Request('http://localhost/stream'));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('0123');
    expect(quiet).not.toHaveBeenCalled();
  });

  it('leaves a quick answer as it is', async () => {
    const { app } = application(50);
    expect(await (await app.fetch(new Request('http://localhost/quick'))).text()).toBe('quick');
  });

  it('has no limit at 0', async () => {
    const { app, release } = application(0);
    const pending = app.fetch(new Request('http://localhost/late'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    release();
    expect(await (await pending).text()).toBe('late');
  });

  it('is a minute unless set, and refuses what is not a duration', () => {
    expect(DEFAULT_REQUEST_TIMEOUT).toBe(60_000);
    expect(resolveRequestTimeout(undefined)).toBe(60_000);
    expect(resolveRequestTimeout(0)).toBe(0);
    for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => resolveRequestTimeout(value)).toThrow('auwla: requestTimeout takes milliseconds');
    }
    expect(() => serve({ define: createDefine(), requestTimeout: -5 })).toThrow('requestTimeout');
  });
});
