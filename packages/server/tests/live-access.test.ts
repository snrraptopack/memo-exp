/**
 * A session that ends ends the live reads it opened (FINALIZE G1.22). Middleware ran once, when a
 * live stream opened: with the session removed and the data changed, a new request answered 401
 * while the open stream got the new data. Now the reader's middleware runs again before each later
 * value it is sent, its own read, one shared with others, or a scheduled check, and a refusal ends
 * the read with that answer.
 */
import { describe, expect, it, vi } from 'bun:test';
import { createServerFunctionRoutes, createServerRouter } from '../src/http-router';
import { liveHub } from '../src/live';
import { createSocketRooms } from '../src/websocket/room';
import { prepareSocket } from '../src/websocket/upgrade';

const decoder = new TextDecoder();
const flush = async () => { for (let index = 0; index < 80; index++) await Promise.resolve(); };

/** An app whose middleware lets in a cookie that names a live session, and a live list of notes. */
function notesApp(options: { refresh?: number } = {}) {
  const sessions = new Set(['ada', 'grace']);
  const notes = ['first'];
  let checks = 0, reads = 0;
  const services = {};
  const router = createServerRouter<{ user: string }, unknown, object>({
    services,
    createState: () => ({ user: '' }),
    middleware: [(context, next) => {
      checks++;
      const user = context.request.headers.get('cookie') ?? '';
      if (!sessions.has(user)) return new Response(JSON.stringify({ message: 'Signed out' }), { status: 401, headers: { 'content-type': 'application/json' } });
      context.state.user = user;
      return next();
    }],
    routes: createServerFunctionRoutes<{ user: string }, unknown, object>([{
      id: 'notes', path: '/_fn/notes', method: 'GET', parameters: [], live: () => ['notes'],
      ...(options.refresh === undefined ? {} : { refresh: options.refresh }),
      handler: () => { reads++; return [...notes]; },
    }]),
  });
  return {
    sessions, notes, router,
    counts: () => ({ checks, reads }),
    change(note: string) { notes.push(note); liveHub(services).invalidate(['notes']); },
  };
}

async function open(router: ReturnType<typeof notesApp>['router'], cookie: string, multiplex = false) {
  const response = await router.fetch(multiplex
    ? new Request('https://app.test/_aw/live', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-aw-multiplex': '1' },
      body: JSON.stringify({ version: 1, revision: 1, subscribe: [{ id: 'notes', url: '/_fn/notes', page: false }], unsubscribe: [] }),
    })
    : new Request('https://app.test/_fn/notes', { headers: { cookie, 'x-aw-stream': 'live' } }));
  const reader = response.body!.getReader();
  const frames: string[] = [];
  let closed = false;
  void (async () => {
    for (;;) {
      const chunk = await reader.read().catch(() => ({ done: true as const, value: undefined }));
      if (chunk.done) { closed = true; return; }
      const text = decoder.decode(chunk.value);
      if (!text.startsWith(':') && !text.startsWith('event: session\n')) frames.push(text);
    }
  })();
  return { reader, frames, closed: () => closed };
}

describe.each([false, true])('a live read whose session ends (multiplexed: %p)', (multiplex) => {
  it('ends with the middleware\'s answer at the next change, while others keep reading', async () => {
    const app = notesApp();
    const ada = await open(app.router, 'ada', multiplex);
    const grace = await open(app.router, 'grace', multiplex);
    try {
      await flush();
      expect(ada.frames.at(-1)).toContain('"first"');

      app.sessions.delete('ada');
      app.change('second');
      await flush();
      // Ada's read ends with the 401, and never gets the new note.
      expect(ada.frames.join('')).not.toContain('"second"');
      expect(ada.frames.at(-1)).toContain('event: error');
      expect(ada.frames.at(-1)).toContain('"status":401');
      expect(ada.frames.at(-1)).toContain('Signed out');
      expect(grace.frames.at(-1)).toContain('"second"');

      // Grace's middleware runs again before each value she is sent, and she keeps reading.
      const before = app.counts().checks;
      app.change('third');
      await flush();
      expect(grace.frames.at(-1)).toContain('"third"');
      expect(app.counts().checks).toBe(before + 1);
      expect(ada.frames.join('')).not.toContain('"third"');
    } finally {
      await ada.reader.cancel().catch(() => {});
      await grace.reader.cancel().catch(() => {});
    }
  });
});

it('checks access before a scheduled check, so an ended session is noticed with no change', async () => {
  vi.useFakeTimers();
  const app = notesApp({ refresh: 1000 });
  const ada = await open(app.router, 'ada');
  try {
    await flush();
    app.sessions.delete('ada');
    app.notes.push('quiet change');
    vi.advanceTimersByTime(1000);
    await flush();
    expect(ada.frames.join('')).not.toContain('quiet change');
    expect(ada.frames.at(-1)).toContain('"status":401');
    expect(ada.closed()).toBe(true);
  } finally {
    await ada.reader.cancel().catch(() => {});
    vi.useRealTimers();
  }
});

it('checks each reader of a check shared by several (D13)', async () => {
  vi.useFakeTimers();
  const app = notesApp({ refresh: 1000 });
  const ada = await open(app.router, 'ada');
  const grace = await open(app.router, 'grace');
  try {
    await flush();
    app.sessions.delete('ada');
    app.notes.push('quiet change');
    vi.advanceTimersByTime(1000);
    await flush();
    // One check read the notes for both; only Grace may still see them.
    expect(app.counts().reads).toBe(3);
    expect(grace.frames.at(-1)).toContain('quiet change');
    expect(ada.frames.join('')).not.toContain('quiet change');
    expect(ada.frames.at(-1)).toContain('"status":401');
  } finally {
    await ada.reader.cancel().catch(() => {});
    await grace.reader.cancel().catch(() => {});
    vi.useRealTimers();
  }
});

it('closes a WebSocket at its next message once its session ended', async () => {
  const sessions = new Set(['ada']);
  const received: unknown[] = [];
  const router = createServerRouter({
    middleware: [(context, next) => sessions.has(context.request.headers.get('cookie') ?? '') ? next() : new Response('Signed out', { status: 401 })],
    routes: createServerFunctionRoutes([{
      id: 'chat', path: '/_fn/chat', method: 'WEBSOCKET', parameters: [], live: () => ['chat'],
      handler: () => ({ message: (value: unknown) => { received.push(value); return undefined; } }),
    }]),
  });
  const { prepared } = await prepareSocket(
    new Request('https://app.test/_fn/chat?args=%7B%7D', { headers: { upgrade: 'websocket', cookie: 'ada' } }),
    (request) => router.fetch(request),
  );
  const sent: string[] = [];
  const closed: [number, string][] = [];
  const peer = { send: (text: string) => { sent.push(text); }, close: (code: number, reason: string) => { closed.push([code, reason]); } };
  const rooms = createSocketRooms();
  const connection = rooms.open(prepared, peer);
  await flush();

  rooms.message(connection, JSON.stringify({ id: 1, value: 'hello' }));
  await flush();
  expect(received).toEqual(['hello']);

  sessions.delete('ada');
  rooms.message(connection, JSON.stringify({ id: 2, value: 'after sign-out' }));
  await flush();
  expect(received).toEqual(['hello']);
  expect(sent.at(-1)).toContain('"status":401');
  expect(closed).toEqual([[1008, 'Access ended']]);
  rooms.close(connection);
});

it('runs the middleware once when a read opens, as before', async () => {
  const app = notesApp();
  const ada = await open(app.router, 'ada');
  try {
    await flush();
    expect(app.counts()).toEqual({ checks: 1, reads: 1 });
  } finally {
    await ada.reader.cancel().catch(() => {});
  }
});
