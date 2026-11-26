/**
 * A server function's arguments travel as JSON. In development the facade checks them first
 * (`checkServerFunctionArguments`), since JSON sends a file as `{}` without a word (FINALIZE D6).
 */
import { expect, it } from 'bun:test';
import { checkServerFunctionArguments } from '@memoized-dom/data/internal';

it('refuses a file passed as an ordinary argument, naming the endpoint, the argument and a form', () => {
  const photo = new File(['bytes'], 'photo.png', { type: 'image/png' });
  expect(() => checkServerFunctionArguments('/_fn/notes/saveNote', { text: 'hi', photo })).toThrow(
    'memo-dom: /_fn/notes/saveNote was called with a file at photo, which JSON can\'t send whole. '
      + 'Send it in a form instead: `<form action={…}>`, or `$forms`.',
  );
  // Inside an argument too, at its place.
  expect(() => checkServerFunctionArguments('/_fn/notes/saveNote', { note: { attachments: [photo] } }))
    .toThrow('a file at note.attachments[0]');
});

it('refuses what else JSON loses, and lets through what it says it becomes', () => {
  expect(() => checkServerFunctionArguments('/_fn/tags/save', { tags: new Set(['a']) }))
    .toThrow('a Set at tags, which JSON can\'t send whole. Send an array (`[...set]`).');
  // A date says what it becomes (`toJSON`), and plain values are what they are.
  expect(() => checkServerFunctionArguments('/_fn/events/save', {
    when: new Date(0), title: 'Launch', count: 3, tags: ['a'], missing: undefined, nothing: null,
  })).not.toThrow();
});
