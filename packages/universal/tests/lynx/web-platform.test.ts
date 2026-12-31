/**
 * The main thread's web platform (`lynx/web-platform/`), tested in Bun. Where Bun has the same
 * API, the result is compared with Bun's, which follows the same standards: the classes here are
 * imported directly, so Bun's own globals stay as they are.
 */
import { describe, expect, it } from 'bun:test';
import { AbortController, AbortSignal } from '../../lynx/web-platform/abort';
import { Blob, File } from '../../lynx/web-platform/blob';
import { base64ToBytes, bytesToBase64 } from '../../lynx/web-platform/bytes';
import { Event, EventTarget } from '../../lynx/web-platform/events';
import { FormData, decodeMultipart, encodeMultipart } from '../../lynx/web-platform/form-data';
import { Headers } from '../../lynx/web-platform/headers';
import { Request } from '../../lynx/web-platform/request';
import { Response } from '../../lynx/web-platform/response';
import { ReadableStream } from '../../lynx/web-platform/streams';
import { structuredClone } from '../../lynx/web-platform/structured-clone';
import { TextDecoder, TextEncoder } from '../../lynx/web-platform/text';

/** Random bytes, the same on every run: a simple linear congruential generator. */
function seededBytes(length: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let state = seed;
  for (let index = 0; index < length; index++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    bytes[index] = state & 255;
  }
  return bytes;
}

describe('bytes', () => {
  it('writes and reads base64 as Node does, for every length of the last group', () => {
    for (let length = 0; length < 70; length++) {
      const bytes = seededBytes(length, length + 1);
      const text = bytesToBase64(bytes);
      expect(text).toBe(Buffer.from(bytes).toString('base64'));
      expect([...base64ToBytes(text)]).toEqual([...bytes]);
    }
  });

  it('rejects text that is not base64', () => {
    expect(() => base64ToBytes('abc')).toThrow(TypeError);
    expect(() => base64ToBytes('ab$=')).toThrow(TypeError);
  });
});

describe('TextEncoder and TextDecoder', () => {
  it('encodes as Bun does, a lone surrogate included', () => {
    const native = new globalThis.TextEncoder();
    for (const text of ['', 'plain', 'é ✓ 中文', '😀 pair', 'lone \ud800 high', 'lone \udc00 low']) {
      expect([...new TextEncoder().encode(text)]).toEqual([...native.encode(text)]);
    }
  });

  it('writes only whole characters with encodeInto', () => {
    const target = new Uint8Array(5);
    // "a" is one byte and "😀" four: the second "😀" does not fit.
    expect(new TextEncoder().encodeInto('a😀😀', target)).toEqual({ read: 3, written: 5 });
  });

  it('decodes any bytes as Bun does, bad sequences included', () => {
    const native = new globalThis.TextDecoder();
    for (let seed = 1; seed <= 200; seed++) {
      const bytes = seededBytes(1 + (seed % 40), seed);
      expect(new TextDecoder().decode(bytes)).toBe(native.decode(bytes));
    }
  });

  it('decodes long texts of all sorts of characters, and one bad byte anywhere in them', () => {
    const native = new globalThis.TextDecoder();
    // Characters of one to four bytes, so that a group of thousands ends at each place in one of them.
    for (const text of ['plain "text" %41 ', 'é', 'ab✓', '😀', 'a😀é✓', '\0\u007f\u0080\u07ff\u0800\uffff\ufeff']) {
      const long = new globalThis.TextEncoder().encode(text.repeat(9000));
      for (const start of [0, 1, 2, 3]) {
        const bytes = long.subarray(start);
        expect(new TextDecoder().decode(bytes) === native.decode(bytes)).toBe(true);
      }
      const damaged = long.slice();
      damaged[8193] = 0xff;
      expect(new TextDecoder().decode(damaged) === native.decode(damaged)).toBe(true);
      expect(() => new TextDecoder('utf-8', { fatal: true }).decode(damaged)).toThrow(TypeError);
    }
  });

  it('decodes in pieces of any size as Bun does', () => {
    const bytes = new Uint8Array([...new globalThis.TextEncoder().encode('\ufeffé✓😀 done \ufeff'), 0xe2, 0x82, 0x41, 0xf0, 0x9f, ...seededBytes(60, 5)]);
    for (const options of [{}, { ignoreBOM: true }]) {
      for (let size = 1; size < 12; size++) {
        const ours = new TextDecoder('utf-8', options);
        const native = new globalThis.TextDecoder('utf-8', options);
        for (let from = 0; from < bytes.length; from += size) {
          const piece = bytes.subarray(from, from + size);
          expect(ours.decode(piece, { stream: true })).toBe(native.decode(piece, { stream: true }));
        }
        expect(ours.decode()).toBe(native.decode());
      }
    }
  });

  it('keeps a character split between chunks when streaming', () => {
    const bytes = new TextEncoder().encode('é✓😀 done');
    const native = new globalThis.TextDecoder();
    for (let split = 0; split <= bytes.length; split++) {
      const decoder = new TextDecoder();
      const text = decoder.decode(bytes.subarray(0, split), { stream: true }) + decoder.decode(bytes.subarray(split));
      expect(text).toBe(native.decode(bytes));
    }
  });

  it('drops a leading byte order mark unless asked to keep it, and throws when fatal', () => {
    const withMark = new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]);
    expect(new TextDecoder().decode(withMark)).toBe('hi');
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(withMark)).toBe('\ufeffhi');
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xc3]))).toThrow(TypeError);
    expect(() => new TextDecoder('latin1')).toThrow(RangeError);
  });
});

describe('events and abort signals', () => {
  it('runs listeners in order, once listeners once, and stops on stopImmediatePropagation', () => {
    const target = new EventTarget();
    const seen: string[] = [];
    target.addEventListener('ping', () => seen.push('first'), { once: true });
    target.addEventListener('ping', (event) => {
      seen.push('second');
      event.stopImmediatePropagation();
    });
    target.addEventListener('ping', () => seen.push('third'));

    target.dispatchEvent(new Event('ping'));
    target.dispatchEvent(new Event('ping'));
    expect(seen).toEqual(['first', 'second', 'second']);
  });

  it('aborts once, with an AbortError by default, and tells onabort and the listeners', () => {
    const controller = new AbortController();
    const seen: string[] = [];
    controller.signal.onabort = () => seen.push('onabort');
    controller.signal.addEventListener('abort', () => seen.push('listener'));

    controller.abort();
    controller.abort('again');
    expect(seen).toEqual(['onabort', 'listener']);
    expect((controller.signal.reason as DOMException).name).toBe('AbortError');
    expect(() => controller.signal.throwIfAborted()).toThrow();
  });

  it('combines signals with any, and times out with timeout', async () => {
    const first = new AbortController();
    const second = new AbortController();
    const combined = AbortSignal.any([first.signal, second.signal]);
    second.abort('second');
    expect(combined.reason).toBe('second');

    const timed = AbortSignal.timeout(10);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect((timed.reason as DOMException).name).toBe('TimeoutError');
  });

  it('cannot be made with new', () => {
    expect(() => new AbortSignal()).toThrow(TypeError);
  });
});

describe('ReadableStream', () => {
  it('hands out queued chunks, then done, after the source closes', async () => {
    const stream = new ReadableStream<string>({
      start(controller) {
        controller.enqueue('a');
        controller.enqueue('b');
        controller.close();
      },
    });
    const reader = stream.getReader();
    expect(await reader.read()).toEqual({ done: false, value: 'a' });
    expect(await reader.read()).toEqual({ done: false, value: 'b' });
    expect(await reader.read()).toEqual({ done: true, value: undefined });
    await reader.closed;
  });

  it('pulls only as chunks are wanted', async () => {
    let pulls = 0;
    const stream = new ReadableStream<number>({
      pull(controller) {
        pulls++;
        controller.enqueue(pulls);
        if (pulls === 3) controller.close();
      },
    }, { highWaterMark: 0 });

    await Promise.resolve();
    expect(pulls).toBe(0);

    const values: number[] = [];
    for await (const value of stream) {
      values.push(value);
    }
    expect(values).toEqual([1, 2, 3]);
  });

  it('tells the source when canceled, and fails reads when errored', async () => {
    const reasons: unknown[] = [];
    const canceled = new ReadableStream({ cancel: (reason) => void reasons.push(reason) });
    await canceled.cancel('done with it');
    expect(reasons).toEqual(['done with it']);

    let fail!: (reason: unknown) => void;
    const failing = new ReadableStream({ start: (controller) => void (fail = controller.error) });
    const read = failing.getReader().read();
    fail(new Error('broken'));
    await expect(read).rejects.toThrow('broken');
  });

  it('splits into two with tee, each with every chunk', async () => {
    const [left, right] = ReadableStream.from(['x', 'y']).tee();
    const readAll = async (stream: ReadableStream<string>) => {
      const chunks: string[] = [];
      for await (const chunk of stream) chunks.push(chunk);
      return chunks;
    };
    expect(await Promise.all([readAll(left), readAll(right)])).toEqual([['x', 'y'], ['x', 'y']]);
  });

  it('allows one reader at a time, and rejects waiting reads on release', async () => {
    const stream = new ReadableStream();
    const reader = stream.getReader();
    expect(() => stream.getReader()).toThrow(TypeError);

    const waiting = reader.read();
    reader.releaseLock();
    await expect(waiting).rejects.toThrow(TypeError);
    expect(stream.locked).toBe(false);
  });
});

describe('Headers', () => {
  it('reads names in any case, joins repeats, and keeps cookies apart', () => {
    const headers = new Headers({ 'Content-Type': 'text/plain' });
    headers.append('X-Many', ' a ');
    headers.append('x-many', 'b');
    headers.append('Set-Cookie', 'one=1');
    headers.append('set-cookie', 'two=2, more');

    expect(headers.get('content-type')).toBe('text/plain');
    expect(headers.get('X-MANY')).toBe('a, b');
    expect(headers.getSetCookie()).toEqual(['one=1', 'two=2, more']);
    expect([...headers]).toEqual([
      ['content-type', 'text/plain'],
      ['set-cookie', 'one=1'],
      ['set-cookie', 'two=2, more'],
      ['x-many', 'a, b'],
    ]);
  });

  it('refuses names and values HTTP cannot carry', () => {
    expect(() => new Headers({ 'bad name': 'x' })).toThrow(TypeError);
    expect(() => new Headers({ ok: 'line\nbreak' })).toThrow(TypeError);
  });
});

describe('Blob, File and FormData', () => {
  it('holds bytes, slices them, and reads them back', async () => {
    const blob = new Blob(['hé', new Uint8Array([33])], { type: 'Text/Plain' });
    expect(blob.size).toBe(4);
    expect(blob.type).toBe('text/plain');
    expect(await blob.text()).toBe('hé!');
    expect(await blob.slice(-1).text()).toBe('!');

    const file = new File(['x'], 'note.txt', { lastModified: 5 });
    expect([file.name, file.lastModified, file instanceof Blob]).toEqual(['note.txt', 5, true]);
  });

  it('encodes a form that Bun reads back field by field', async () => {
    const form = new FormData();
    form.append('title', 'Trip "notes"');
    form.append('lines', 'one\ntwo');
    form.append('photo', new Blob([new Uint8Array([0, 255])], { type: 'image/png' }), 'photo.png');
    const encoded = encodeMultipart(form);

    const read = await new globalThis.Response(encoded.content.bytesHere! as Uint8Array<ArrayBuffer>, {
      headers: { 'content-type': encoded.contentType },
    }).formData();
    const photo = read.get('photo') as globalThis.File;
    expect(read.get('title')).toBe('Trip "notes"');
    expect(read.get('lines')).toBe('one\r\ntwo');
    expect([photo.name, photo.type, [...new Uint8Array(await photo.arrayBuffer())]]).toEqual(['photo.png', 'image/png', [0, 255]]);
  });

  it('reads a form Bun encoded', async () => {
    const form = new globalThis.FormData();
    form.append('name', 'Ama');
    form.append('file', new globalThis.File(['notes'], 'notes.txt', { type: 'text/plain' }));
    const encoded = new globalThis.Response(form);
    // Read before the body: Bun forgets a form body's content type once the body is read.
    const contentType = encoded.headers.get('content-type')!;
    const bytes = new Uint8Array(await encoded.arrayBuffer());

    const read = decodeMultipart(bytes, contentType);
    const file = read.get('file') as File;
    expect(read.get('name')).toBe('Ama');
    // Bun names the file's charset in its type.
    expect([file.name, file.type, await file.text()]).toEqual(['notes.txt', 'text/plain;charset=utf-8', 'notes']);
  });

  it('replaces every field of a name with set', () => {
    const form = new FormData();
    form.append('tag', 'a');
    form.append('other', 'x');
    form.append('tag', 'b');
    form.set('tag', 'c');
    expect([...form]).toEqual([['tag', 'c'], ['other', 'x']]);
  });
});

describe('Request and Response', () => {
  it('gives a body its content type and reads it once', async () => {
    const request = new Request('http://example.com/a', { method: 'post', body: new URLSearchParams({ q: '1' }) });
    expect(request.method).toBe('POST');
    expect(request.headers.get('content-type')).toBe('application/x-www-form-urlencoded;charset=UTF-8');
    expect(await request.text()).toBe('q=1');
    expect(request.bodyUsed).toBe(true);
    await expect(request.text()).rejects.toThrow(TypeError);
  });

  it('refuses a body on GET, a relative URL without a server, and a forbidden method', () => {
    expect(() => new Request('http://example.com', { body: 'x' })).toThrow(TypeError);
    expect(() => new Request('/relative')).toThrow(/no server/);
    expect(() => new Request('http://example.com', { method: 'TRACE' })).toThrow(TypeError);
  });

  it('makes JSON responses, redirects, and clones with two bodies', async () => {
    const response = Response.json({ ok: 1 }, { status: 201 });
    expect([response.status, response.ok, response.headers.get('content-type')]).toEqual([201, true, 'application/json']);
    const copy = response.clone();
    expect(await response.json()).toEqual({ ok: 1 });
    expect(await copy.json()).toEqual({ ok: 1 });

    expect(Response.redirect('http://example.com/next', 307).headers.get('location')).toBe('http://example.com/next');
    expect(() => new Response('body', { status: 204 })).toThrow(TypeError);
    expect(() => new Response(null, { status: 99 })).toThrow(RangeError);
  });

  it('reads a stream body to its end', async () => {
    const response = new Response(ReadableStream.from([new Uint8Array([104, 105])]));
    expect(await response.text()).toBe('hi');
  });
});

describe('structuredClone', () => {
  it('copies what a browser copies, keeping shared and circular references', () => {
    const shared = { name: 'shared' };
    const original: Record<string, unknown> = {
      when: new Date(5),
      pattern: /a+/gi,
      map: new Map([[1, shared]]),
      set: new Set([shared]),
      bytes: new Uint8Array([1, 2]),
      error: new TypeError('bad'),
      list: [shared, shared],
    };
    original.self = original;

    const copy = structuredClone(original);
    expect(copy).not.toBe(original);
    expect(copy.self).toBe(copy);
    expect((copy.list as unknown[])[0]).toBe((copy.list as unknown[])[1]);
    expect((copy.map as Map<number, unknown>).get(1)).toBe((copy.list as unknown[])[0]);
    expect((copy.when as Date).getTime()).toBe(5);
    expect(String(copy.pattern)).toBe('/a+/gi');
    expect([...(copy.bytes as Uint8Array)]).toEqual([1, 2]);
    expect(copy.error).toBeInstanceOf(TypeError);
  });

  it('refuses functions and symbols', () => {
    expect(() => structuredClone({ run() {} })).toThrow(/could not be cloned/);
    expect(() => structuredClone(Symbol('s'))).toThrow(/could not be cloned/);
  });
});
