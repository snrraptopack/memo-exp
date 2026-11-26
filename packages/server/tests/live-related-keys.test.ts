/**
 * A live read that notices a change, while checking an outside service, refreshes another key with
 * `define.invalidate`: a transfer whose status changed also refreshes the inbox (FINALIZE D12).
 */
import { expect, it, vi } from 'bun:test';
import { createDefine, serve } from '../src/index';
import { createServerFunctionRoutes } from '../src/http-router';

const flush = async () => { for (let index = 0; index < 80; index++) await Promise.resolve(); };

it("refreshes the inbox once when a scheduled check finds a transfer's new status", async () => {
  vi.useFakeTimers();
  const define = createDefine();
  // The bank, which can't say when a status changes, and the app's own records.
  let bankStatus = 'pending';
  let saved = 'pending';
  const inbox: string[] = [];
  let bankChecks = 0, inboxReads = 0;

  const app = serve({ define });
  (app as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(
    createServerFunctionRoutes([
      {
        id: 'transfer', path: '/_fn/transfer', method: 'GET', parameters: [{ name: 'id', optional: false, queryKind: 'string' }],
        live: (_context, id) => ['transfer', String(id)],
        refresh: 1000,
        async handler(_context, id) {
          bankChecks++;
          // True only when the status is new, after saving it and adding the inbox item.
          const changed = bankStatus !== saved;
          if (changed) {
            saved = bankStatus;
            inbox.push(`Transfer ${String(id)} is ${bankStatus}`);
            define.invalidate(['inbox', 'ada']);
          }
          return { id, status: saved };
        },
      },
      {
        id: 'inbox', path: '/_fn/inbox', method: 'GET', parameters: [],
        live: () => ['inbox', 'ada'],
        handler() {
          inboxReads++;
          return [...inbox];
        },
      },
    ]),
  );

  const frames: string[][] = [];
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
  const open = async (path: string) => {
    const response = await app.fetch(new Request(`https://app.test${path}`, { headers: { 'x-mmd-stream': 'live' } }));
    const reader = response.body!.getReader();
    readers.push(reader);
    const received: string[] = [];
    frames.push(received);
    void (async () => {
      for (;;) {
        const next = await reader.read().catch(() => ({ done: true as const, value: undefined }));
        if (next.done) return;
        received.push(new TextDecoder().decode(next.value));
      }
    })();
    return received;
  };

  try {
    // Two people watch the transfer, one the inbox.
    const ada = await open('/_fn/transfer?id=t1');
    const grace = await open('/_fn/transfer?id=t1');
    const adaInbox = await open('/_fn/inbox');
    await flush();
    expect([bankChecks, inboxReads]).toEqual([2, 1]);

    bankStatus = 'settled';
    vi.advanceTimersByTime(1000);
    await flush();
    // One shared check found it, saved it, and the inbox was read once more.
    expect(bankChecks).toBe(3);
    expect(inboxReads).toBe(2);
    expect(adaInbox.at(-1)).toContain('Transfer t1 is settled');
    expect(ada.at(-1)).toContain('"status":"settled"');
    expect(grace.at(-1)).toContain('"status":"settled"');

    // The next check sees nothing new, and nothing repeats.
    vi.advanceTimersByTime(1000);
    await flush();
    expect(bankChecks).toBe(4);
    expect(inboxReads).toBe(2);
    expect(inbox).toEqual(['Transfer t1 is settled']);
  } finally {
    await Promise.all(readers.map(reader => reader.cancel()));
    vi.useRealTimers();
  }
});
