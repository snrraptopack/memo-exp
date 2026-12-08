/** A WebSocket server function's connection in the browser (`socket.ts`). */
import { afterEach, expect, it, vi } from 'bun:test';
import { createBuildScope } from '@auwla/runtime';
import { createSocketConnection, trackSocketConnection } from '../src/socket';
import { stubGlobal, unstubAllGlobals } from '../../../test-support/helpers';

class FakeSocket extends EventTarget {
  static opened: FakeSocket[] = [];
  readonly sent: string[] = [];
  closed = false;
  constructor(readonly url: URL) {
    super();
    FakeSocket.opened.push(this);
  }
  send(text: string): void {
    this.sent.push(text);
  }
  close(): void {
    this.closed = true;
  }
  ready(value: unknown): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'ready', value }) }));
  }
  result(id: number, value: unknown): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'result', id, value }) }));
  }
  drop(code: number): void {
    this.dispatchEvent(Object.assign(new Event('close'), { code, reason: '' }));
  }
}

afterEach(() => {
  vi.useRealTimers();
  unstubAllGlobals();
  FakeSocket.opened = [];
});

function connection() {
  vi.useFakeTimers();
  stubGlobal('location', new URL('https://app.test/chat'));
  stubGlobal('WebSocket', FakeSocket);
  return createSocketConnection('/_fn/chat', { args: '{}' });
}

it('keeps reconnecting to a server that stays away, waiting at most 30 seconds', async () => {
  const room = connection();
  FakeSocket.opened[0]!.ready({ messages: [] });
  await room.ready;

  const waits: number[] = [];
  for (let drop = 0; drop < 12; drop++) {
    const opened = FakeSocket.opened.length;
    FakeSocket.opened.at(-1)!.drop(1006);
    expect(trackSocketConnection(room)?.status).toBe('connecting');
    let waited = 0;
    while (FakeSocket.opened.length === opened) {
      vi.advanceTimersByTime(250);
      waited += 250;
    }
    waits.push(waited);
  }
  expect(waits.slice(0, 6)).toEqual([250, 500, 1000, 2000, 4000, 8000]);
  expect(waits.slice(-3)).toEqual([30_000, 30_000, 30_000]);
  expect(FakeSocket.opened.at(-1)!.url.href).toBe('wss://app.test/_fn/chat?args=%7B%7D');

  // Back: the wait starts over.
  FakeSocket.opened.at(-1)!.ready({ messages: [] });
  expect(trackSocketConnection(room)?.status).toBe('open');
  const opened = FakeSocket.opened.length;
  FakeSocket.opened.at(-1)!.drop(1011);
  vi.advanceTimersByTime(250);
  expect(FakeSocket.opened.length).toBe(opened + 1);
  room.close();
});

it('stays closed when the server refuses it, or when it is closed', async () => {
  const room = connection();
  FakeSocket.opened[0]!.ready({});
  await room.ready;
  FakeSocket.opened[0]!.drop(1008);
  vi.advanceTimersByTime(60_000);
  expect(FakeSocket.opened).toHaveLength(1);
  expect(trackSocketConnection(room)?.status).toBe('error');

  const other = connection();
  FakeSocket.opened[1]!.ready({});
  await other.ready;
  other.close();
  vi.advanceTimersByTime(60_000);
  expect(FakeSocket.opened).toHaveLength(2);
  expect(trackSocketConnection(other)?.status).toBe('closed');
});

it('replays the initial ready snapshot once to the first onMessage listener attached after ready', async () => {
  const room = connection();
  FakeSocket.opened[0]!.ready({ messages: ['hello'] });
  await room.ready;

  const first: unknown[] = [];
  const second: unknown[] = [];
  room.onMessage((value) => first.push(value));
  room.onMessage((value) => second.push(value));

  expect(first).toEqual([{ messages: ['hello'] }]);
  expect(second).toEqual([]);
  room.close();
});

it('queues send() while connecting and flushes once ready arrives', async () => {
  const room = connection();
  expect(trackSocketConnection(room)?.status).toBe('connecting');

  const response = room.send({ action: 'read' });
  expect(FakeSocket.opened[0]!.sent).toHaveLength(0);

  FakeSocket.opened[0]!.ready({ messages: [] });
  expect(FakeSocket.opened[0]!.sent).toEqual([JSON.stringify({ id: 1, value: { action: 'read' } })]);
  FakeSocket.opened[0]!.result(1, { ok: true });
  await expect(response).resolves.toEqual({ ok: true });

  // Timeout if a reconnect never completes.
  FakeSocket.opened[0]!.drop(1006);
  expect(trackSocketConnection(room)?.status).toBe('connecting');
  const timedOut = room.send({ action: 'ping' });
  vi.advanceTimersByTime(5_000);
  await expect(timedOut).rejects.toThrow('WebSocket is not connected');
  room.close();
});

it('retains an active socket across reactive re-evaluations with equal arguments and closes it when arguments change', () => {
  vi.useFakeTimers();
  stubGlobal('location', new URL('https://app.test/chat'));
  stubGlobal('WebSocket', FakeSocket);

  const scope = createBuildScope();

  // Setup pass opens room "general".
  const setupFrame = scope.enter();
  const first = createSocketConnection('/_fn/chat/joinRoom', { args: JSON.stringify({ id: 'general' }) });
  scope.leave(setupFrame);
  expect(FakeSocket.opened).toHaveLength(1);

  // Reactive prop churn re-runs with a new object carrying the same room.id -> same socket, zero churn.
  const sameFrame = scope.enter();
  const second = createSocketConnection('/_fn/chat/joinRoom', { args: JSON.stringify({ id: 'general' }) });
  scope.leave(sameFrame);
  expect(second).toBe(first);
  expect(FakeSocket.opened).toHaveLength(1);
  expect(FakeSocket.opened[0]!.closed).toBe(false);

  // Switching to room "random" closes the old socket and opens a new one.
  const nextFrame = scope.enter();
  const third = createSocketConnection('/_fn/chat/joinRoom', { args: JSON.stringify({ id: 'random' }) });
  scope.leave(nextFrame);
  expect(third).not.toBe(first);
  expect(FakeSocket.opened).toHaveLength(2);
  expect(FakeSocket.opened[0]!.closed).toBe(true);
  expect(FakeSocket.opened[1]!.url.href).toContain('random');

  third.close();
});
