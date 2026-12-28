/** How long a request may take to be answered: `serve({ requestTimeout })` (FINALIZE P3). */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { createDefine, serve } from '../src/index';
import { createAnswerLimit, DEFAULT_REQUEST_TIMEOUT, resolveRequestTimeout } from '../src/request-timeout';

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

  // One timer serves every request, set for the oldest; a Worker needs one each.
  for (const shared of [true, false]) {
    it(`gives each request its own limit, whenever it came (${shared ? 'one timer' : 'a timer each'})`, async () => {
      const inTime = createAnswerLimit(60, shared);
      const request = new Request('http://localhost/x');
      const never = () => new Promise<Response>(() => {});
      const started = performance.now();
      const took = (answer: Promise<Response>) => answer.then((response) => ({ status: response.status, at: performance.now() - started }));
      const first = took(inTime(request, never()));
      const quick = took(inTime(request, Promise.resolve(new Response('quick'))));
      await Bun.sleep(30);
      const second = took(inTime(request, never()));
      expect((await quick).status).toBe(200);
      const [one, two] = [await first, await second];
      expect([one.status, two.status]).toEqual([504, 504]);
      expect(one.at).toBeGreaterThanOrEqual(59);
      expect(two.at).toBeGreaterThanOrEqual(89);
      // After both ran out, the next request gets a whole limit again.
      const third = took(inTime(request, never()));
      expect((await third).at - two.at).toBeGreaterThanOrEqual(59);
      await expect(inTime(request, Promise.reject(new Error('failed')))).rejects.toThrow('failed');
    });
  }

  // The last steps of answering count too: an `onError` that stalls holds the connection as a handler does.
  for (const shared of [true, false]) {
    it(`covers what finishes an answer, with ${shared ? 'the shared timer' : 'a timer for each request'}`, async () => {
      const inTime = createAnswerLimit(40, shared);
      const request = new Request('http://localhost/x');
      const answered = () => Promise.resolve(new Response('answered'));
      const refused = () => Promise.reject<Response>(new Error('failed'));
      const status = (answer: Promise<Response>) => Promise.race([answer.then((response) => response.status), Bun.sleep(1_000).then(() => 'no answer')]);
      const never = () => new Promise<Response>(() => {});

      expect(await status(inTime(request, answered(), never))).toBe(504);
      expect(await status(inTime(request, refused(), undefined, never))).toBe(504);
      // One that takes a while, within the limit, is the answer.
      expect(await status(inTime(request, answered(), async () => { await Bun.sleep(5); return new Response(null, { status: 201 }); }))).toBe(201);
      await expect(inTime(request, answered(), async () => { throw new Error('finish'); })).rejects.toThrow('finish');
      await expect(inTime(request, refused(), undefined, () => { throw new Error('fail'); })).rejects.toThrow('fail');
    });

    it(`lets go of what finishes after the limit, with ${shared ? 'the shared timer' : 'a timer for each request'}`, async () => {
      const inTime = createAnswerLimit(20, shared);
      const request = new Request('http://localhost/x');
      const unhandled: unknown[] = [];
      const note = (error: unknown): void => { unhandled.push(error); };
      process.on('unhandledRejection', note);
      try {
        let cancelled = 0;
        const streaming = () => new Response(new ReadableStream({ cancel() { cancelled++; } }));
        // Both finish once the limit has passed, however late a busy process ran the timers: with a
        // sleep of 40 ms instead, a full run could finish them before the limit of 20.
        const passed = Promise.withResolvers<void>();
        const lateBody = inTime(request, Promise.resolve(new Response('x')), async () => { await passed.promise; return streaming(); });
        const lateFailure = inTime(request, Promise.resolve(new Response('x')), async () => { await passed.promise; throw new Error('too late'); });
        expect([(await lateBody).status, (await lateFailure).status]).toEqual([504, 504]);
        passed.resolve();
        await Bun.sleep(5);
        expect(cancelled).toBe(1);
        expect(unhandled).toEqual([]);
      } finally {
        process.off('unhandledRejection', note);
      }
    });
  }

  it('answers 504 when `onError` stalls, whether the handler failed at once or later', async () => {
    const app = serve({ define: createDefine(), requestTimeout: 40, onError: () => new Promise<Response>(() => {}) });
    app.get('/now', () => { throw new Error('now'); });
    app.get('/later', async () => { await Bun.sleep(1); throw new Error('later'); });
    for (const path of ['/now', '/later']) {
      const answer = await Promise.race([app.fetch(new Request(`http://localhost${path}`)), Bun.sleep(1_000)]);
      expect(answer?.status).toBe(504);
    }
  });

  it('gives a whole limit to a request that comes after the process was busy', async () => {
    const inTime = createAnswerLimit(160);
    const request = new Request('http://localhost/x');
    const never = () => new Promise<Response>(() => {});
    const first = inTime(request, never());
    // Nothing ticks meanwhile, longer than half the limit.
    const busyUntil = performance.now() + 100;
    while (performance.now() < busyUntil);
    const started = performance.now();
    const second = inTime(request, never()).then(() => performance.now() - started);
    expect((await first).status).toBe(504);
    const took = await second;
    expect(took).toBeGreaterThanOrEqual(159);
    expect(took).toBeLessThan(400);
  });

  it('does not keep an idle process running', async () => {
    const script = `import { createAnswerLimit } from ${JSON.stringify(new URL('../src/request-timeout.ts', import.meta.url).href)};
      const inTime = createAnswerLimit(60_000);
      await inTime(new Request('http://localhost/x'), Promise.resolve(new Response('quick')));`;
    const child = Bun.spawn([process.execPath, '-e', script], { stdout: 'ignore', stderr: 'inherit' });
    expect(await Promise.race([child.exited, Bun.sleep(5_000).then(() => 'still running')])).toBe(0);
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
