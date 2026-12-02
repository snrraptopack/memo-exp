import { describe, expect, it } from 'bun:test';
import { endVercelLiveAt } from '../src/vercel';

describe('Vercel live streams', () => {
  it.each(['direct', 'multiplex'])('closes a %s stream with a reconnect comment and releases its reader', async (mode) => {
    const request = new Request('https://app.test/_aw/live', {
      headers: mode === 'direct' ? { 'x-aw-stream': 'live' } : {},
    });
    const cancelled = Promise.withResolvers<void>();
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('event: value\ndata: {"value":42}\n\n'));
      },
      cancel() {
        cancelled.resolve();
      },
    });
    const headers = new Headers({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    if (mode === 'multiplex') {
      headers.set('x-aw-multiplex', '1');
    }
    const result = endVercelLiveAt(request, new Response(source, { headers }), Date.now() + 10);

    expect(result.headers.get('cache-control')).toBe('no-cache');
    expect(await result.text()).toBe('event: value\ndata: {"value":42}\n\n: aw-reconnect\n\n');
    await cancelled.promise;
    await Bun.sleep(0);
    expect(source.locked).toBe(false);
  });

  it('leaves finite SSE responses alone', () => {
    const request = new Request('https://app.test/_fn/report', { headers: { 'x-aw-stream': 'generator' } });
    const response = new Response('event: done\ndata: {}\n\n', { headers: { 'content-type': 'text/event-stream' } });
    expect(endVercelLiveAt(request, response, Date.now())).toBe(response);
  });
});
