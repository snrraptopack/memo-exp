/**
 * Opt-in data plugins (`@auwla/data/plugins`) and lazy browser transport loading
 * (`lazy-transport.ts`: fetch execution, multipart FormData uploads, binary body hashing,
 * and streaming SSR restoration).
 */
import { describe, expect, it, vi } from 'bun:test';
import { createCoreDataRuntime } from '../src/runtime-core';
import { enableRequestEncoding } from '../src/request-encoding';
import { enableDataRestoration } from '../src/restoration';
import { PendingMultipartPayload, serverFunctionCallRequest } from '../src/server-function-request';
import {
  deliverStreamedDataState,
  enableBinaryRequestBodies,
  enableMultipartUploads,
  enableStreamingRestoration,
  enableSyncFetchTransport,
} from '../src/plugins';
import { exposeDataRuntime } from '../src/client';

describe('data plugins and lazy browser transport', () => {
  it('lazy-loads fetch execution, multipart encoding, and binary body cloning on core runtimes', async () => {
    const seenBodies: unknown[] = [];
    const runtime = enableRequestEncoding(createCoreDataRuntime({
      fetch: async (_url, init) => {
        seenBodies.push(init?.body);
        return Response.json({ ok: true });
      },
    }));
    try {
      // Plain JSON server function call stays plain JSON (no PendingMultipartPayload).
      const plain = serverFunctionCallRequest('POST', { text: 'hello' });
      expect(plain).toEqual({ method: 'POST', body: { text: 'hello' } });

      // File/Blob upload defers multipart FormData encoding lazily until transport executes.
      const photo = new File(['png-bytes'], 'photo.png', { type: 'image/png' });
      const uploadReq = serverFunctionCallRequest('POST', { caption: 'hi', photo });
      expect(uploadReq.headers).toEqual({ 'x-aw-multipart': '1' });
      expect(uploadReq.body).toBeInstanceOf(PendingMultipartPayload);

      const upload = runtime.$fetch<{ ok: boolean }>('/_fn/media/upload', uploadReq as Parameters<typeof runtime.$fetch>[1]);
      await runtime.settle();
      expect(upload.data).toEqual({ ok: true });
      expect(seenBodies[0]).toBeInstanceOf(FormData);
      const sentForm = seenBodies[0] as FormData;
      expect(JSON.parse(String(sentForm.get('__aw_json')))).toEqual({
        caption: 'hi',
        photo: { __aw_f: 0, __aw_t: 'image/png' },
      });
      expect(sentForm.get('__aw_f_0')).toBeInstanceOf(File);

      // Binary Uint8Array body is snapshotted synchronously at $fetch() time even before lazy
      // transport finishes loading, so subsequent caller mutations never alter the sent bytes.
      const bytes = new Uint8Array([1, 2, 3, 4]);
      const bin = runtime.$fetch<{ ok: boolean }>('/api/bytes', { method: 'POST', body: bytes });
      bytes[0] = 9;
      await runtime.settle();
      expect(bin.data).toEqual({ ok: true });
      expect(seenBodies[1]).toBeInstanceOf(Uint8Array);
      expect(Array.from(seenBodies[1] as Uint8Array)).toEqual([1, 2, 3, 4]);
    } finally {
      runtime.clear();
    }
  });

  it('supports opt-in synchronous plugins from @auwla/data/plugins', async () => {
    enableMultipartUploads();
    enableBinaryRequestBodies();
    enableSyncFetchTransport();

    const photo = new File(['bytes'], 'a.png', { type: 'image/png' });
    const req = serverFunctionCallRequest('POST', { photo });
    expect(req.body).toBeInstanceOf(FormData);

    const server = exposeDataRuntime(createCoreDataRuntime({
      fetch: vi.fn(async () => Response.json({ count: 7 })),
    }));
    server.$fetch('/api/count');
    await server.settle();
    const state = server.serializeState();
    server.clear();

    const client = enableStreamingRestoration(enableDataRestoration(createCoreDataRuntime({
      fetch: vi.fn(async () => Response.json({ count: 99 })),
    })));
    try {
      client.restoreState({
        ...state,
        sources: state.sources.map(r => ({ ...r, snapshot: { status: 'pending', streamed: true } })),
      });
      const res = client.$fetch<{ count: number }>('/api/count');
      expect(res.pending).toBe(true);
      deliverStreamedDataState(client, state);
      expect(res.data).toEqual({ count: 7 });
    } finally {
      client.clear();
    }
  });
});
