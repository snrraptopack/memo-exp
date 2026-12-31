/**
 * A response's body as a host sends it (`desktop/text-chunks.js`): text as text, all else as base64. Whichever way it is
 * read (`lynx/web-platform/arriving.ts`), it is what the server sent.
 */
import { describe, expect, it } from 'bun:test';
import { textChunks } from '../../desktop/text-chunks.js';
import type { EncodedBytes, NetworkChannel, NetworkResponsePart } from '../../lynx/network/messages';
import { createFetch } from '../../lynx/web-platform/fetch';

const utf8 = (text: string) => [...new TextEncoder().encode(text)];

/** Bodies of every kind: what is UTF-8, what is not, and what only looks like it. */
const BODIES: Record<string, readonly number[]> = {
  nothing: [],
  JSON: utf8('{"name":"Adwoa 😀","words":["é","✓","中文"]}'),
  'a byte order mark': utf8('\ufeffhello \ufeff'),
  'a NUL': utf8('before\0after 😀'),
  bytes: [0xff, 0x00, 0xc3, 0x28, 0xe2, 0x82, 0x41, 0x80, 0x80, 0x80, 0x80],
  'text, then bytes': [...utf8('some 😀 text'), 0xf0, 0x9f, 0x98],
  'the half of a pair': [0x61, 0xed, 0xa0, 0xbd, 0x62],
};

/** A `fetch` from a server that sends `bytes`, so many at a time. Everything it sent is in `chunks`. */
function served(bytes: readonly number[], size: number, end: 'end' | 'error' | 'never' = 'end') {
  const chunks: EncodedBytes[] = [];
  const aborted: number[] = [];
  const receivers: ((part: NetworkResponsePart) => void)[] = [];
  const tell = (part: NetworkResponsePart) => receivers.forEach((receive) => receive(part));
  const channel: NetworkChannel = {
    async send({ id, url }) {
      tell({ id, kind: 'head', status: 200, statusText: '', headers: [], url, redirected: false });
      const body = textChunks((chunk: EncodedBytes) => {
        chunks.push(chunk);
        tell({ id, kind: 'chunk', ...chunk });
      });
      for (let from = 0; from < bytes.length; from += size) {
        await Promise.resolve();
        body.add(Uint8Array.from(bytes.slice(from, from + size)));
      }
      if (end === 'end') {
        body.end();
        tell({ id, kind: 'end' });
      } else if (end === 'error') {
        tell({ id, kind: 'error', message: 'the line broke' });
      }
    },
    abort: (id) => aborted.push(id),
    onResponse(receive) {
      receivers.push(receive);
      return () => {};
    },
  };
  return { chunks, aborted, fetch: () => createFetch(channel)('http://app.test/') };
}

describe('the body of a response', () => {
  for (const [name, bytes] of Object.entries(BODIES)) {
    it(`is what the server sent, however it is cut and read: ${name}`, async () => {
      const native = (type: string) => new globalThis.Response(Uint8Array.from(bytes), { headers: { 'content-type': type } });
      const text = await native('text/plain').text();

      for (const size of [1, 2, 3, 5, 1000]) {
        const { fetch } = served(bytes, size);
        expect(await (await fetch()).text()).toBe(text);
        expect([...await (await fetch()).bytes()]).toEqual([...bytes]);
        expect([...new Uint8Array(await (await fetch()).arrayBuffer())]).toEqual([...bytes]);

        const read: number[] = [];
        for await (const chunk of (await fetch()).body!) {
          read.push(...chunk);
        }
        expect(read).toEqual([...bytes]);

        const response = await fetch();
        const copy = response.clone();
        expect(await copy.text()).toBe(text);
        expect([...await response.bytes()]).toEqual([...bytes]);

        // Read only once all of it is there.
        const late = await fetch();
        await Bun.sleep(1);
        expect(await late.text()).toBe(text);
      }
    });
  }

  it('comes as text, a character never in two parts', async () => {
    for (const size of [1, 2, 3, 5, 1000]) {
      const { chunks, fetch } = served(BODIES.JSON!, size);
      expect(await (await fetch()).json()).toEqual({ name: 'Adwoa 😀', words: ['é', '✓', '中文'] });
      expect(chunks.every((chunk) => 'text' in chunk && !chunk.text.includes('\ufffd') && chunk.text !== '')).toBe(true);
    }
  });

  it('is read once', async () => {
    const response = await served(BODIES.JSON!, 4).fetch();
    expect(response.bodyUsed).toBe(false);
    const text = response.text();
    expect(response.bodyUsed).toBe(true);
    await expect(response.text()).rejects.toThrow('already been read');
    await expect(response.bytes()).rejects.toThrow('already been read');
    expect(() => response.clone()).toThrow('has been read');
    await text;

    const streamed = await served(BODIES.JSON!, 4).fetch();
    const reader = streamed.body!.getReader();
    await expect(streamed.text()).rejects.toThrow('locked');
    reader.releaseLock();
  });

  it('fails whoever reads it, when the line breaks before its end', async () => {
    const { fetch } = served(BODIES.JSON!, 4, 'error');
    await expect((await fetch()).text()).rejects.toThrow('the line broke');
    await expect((await fetch()).bytes()).rejects.toThrow('the line broke');
    const late = await fetch();
    await Bun.sleep(1);
    await expect(late.text()).rejects.toThrow('the line broke');
    await expect((await fetch()).body!.getReader().read().then(async () => (await fetch()).text())).rejects.toThrow('the line broke');
  });

  it('stops coming once its stream is canceled', async () => {
    const { aborted, fetch } = served(BODIES.JSON!, 4, 'never');
    await (await fetch()).body!.cancel();
    expect(aborted).toHaveLength(1);
  });
});
