/**
 * A server function's arguments travel as JSON, or automatically as multipart `FormData` when a
 * mutation carries a `File` or `Blob`. In development the facade checks them first
 * (`checkServerFunctionArguments`).
 */
import { expect, it } from 'bun:test';
import { checkServerFunctionArguments, serverFunctionRequest } from '@auwla/data/internal';

it('refuses a file on GET/WebSocket calls, but allows File and Blob on mutations', () => {
  const photo = new File(['bytes'], 'photo.png', { type: 'image/png' });
  const clip = new Blob(['audio'], { type: 'audio/webm' });

  expect(() => checkServerFunctionArguments('/_fn/notes/find', { photo })).toThrow(
    'auwla: /_fn/notes/find was called with a file at photo, which JSON can\'t send whole. '
      + 'Send it through a `post`, `put`, `patch`, or `delete` server function (or a `<form action={…}>`).',
  );
  expect(() => checkServerFunctionArguments('/_fn/notes/find', { note: { attachments: [photo] } }))
    .toThrow('a file at note.attachments[0]');

  // Mutations carry File/Blob automatically via multipart FormData.
  expect(() => checkServerFunctionArguments('/_fn/notes/upload', { roomId: 'r1', photo, clip }, true))
    .not.toThrow();
  expect(() => checkServerFunctionArguments('/_fn/notes/upload', { note: { attachments: [photo] } }, true))
    .not.toThrow();
  // Other JSON-lossy values are still rejected on mutations.
  expect(() => checkServerFunctionArguments('/_fn/notes/upload', { tags: new Set(['a']), photo }, true))
    .toThrow('a Set at tags');
});

it('refuses what else JSON loses, and lets through what it says it becomes', () => {
  expect(() => checkServerFunctionArguments('/_fn/tags/save', { tags: new Set(['a']) }))
    .toThrow('a Set at tags, which JSON can\'t send whole. Send an array (`[...set]`).');
  // A date says what it becomes (`toJSON`), and plain values are what they are.
  expect(() => checkServerFunctionArguments('/_fn/events/save', {
    when: new Date(0), title: 'Launch', count: 3, tags: ['a'], missing: undefined, nothing: null,
  })).not.toThrow();
});

it('keeps plain JSON for ordinary mutations and switches to multipart FormData when a File or Blob is present', () => {
  expect(serverFunctionRequest('POST', { name: 'Ada', count: 2 })).toEqual({
    method: 'POST',
    body: { name: 'Ada', count: 2 },
  });
  expect(serverFunctionRequest('DELETE', 'user-1', true)).toEqual({
    method: 'DELETE',
    body: '"user-1"',
    headers: { 'content-type': 'application/json' },
  });

  const photo = new File(['png-bytes'], 'photo.png', { type: 'image/png' });
  const clip = new Blob(['webm-bytes'], { type: 'audio/webm' });
  const encoded = serverFunctionRequest('POST', {
    roomId: 'general',
    durationMs: 1200,
    pinned: true,
    clip,
    attachments: [photo, photo],
  });

  expect(encoded.method).toBe('POST');
  expect(encoded.headers).toEqual({ 'x-aw-multipart': '1' });
  expect(encoded.body).toBeInstanceOf(FormData);

  const form = encoded.body as FormData;
  expect(JSON.parse(String(form.get('__aw_json')))).toEqual({
    roomId: 'general',
    durationMs: 1200,
    pinned: true,
    clip: { __aw_f: 0, __aw_t: 'audio/webm' },
    attachments: [
      { __aw_f: 1, __aw_t: 'image/png' },
      { __aw_f: 1, __aw_t: 'image/png' },
    ],
  });
  expect(form.get('__aw_f_0')).toBeInstanceOf(Blob);
  const part1 = form.get('__aw_f_1') as File;
  expect(part1).toBeInstanceOf(File);
  expect(part1.name).toBe('photo.png');
});
