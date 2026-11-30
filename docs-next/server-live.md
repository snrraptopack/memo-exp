# Live data

Use a live read when a result should stay up to date after it first loads.
For progress from one operation, see [streaming results](./server-streaming.md#streaming-results).

## Define a live read

The full-stack starter gives you a working notes app. Start it and open its URL
in two tabs connected to the same server.

```bash
npm create auwla@latest live-notes -- --template fullstack --runtime bun
cd live-notes
npm run dev
```

The starter's `server/services/notes.ts` supplies `services.notes`, an in-memory
list shared by requests to this server. The read and write both name the
`['notes']` key in `server/functions/notes.ts`.

```ts
// server/functions/notes.ts
import { error } from '@auwla/server';
import { define } from '../define';

export const getNotes = define.function({
  async get({ services }) {
    return services.notes.list();
  },

  live: () => ['notes'],
});

export const addNote = define.function({
  async post({ services }, text: string) {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return error({ message: 'Write something first.' }, { status: 400 });
    }

    if (trimmed.length > 200) {
      return error({ message: 'Keep it under 200 characters.' }, { status: 400 });
    }

    return services.notes.add(trimmed);
  },

  updates: () => ['notes'],
});
```

The page calls `getNotes()` once and renders its value. The form calls
`addNote(text)` when you submit. This is the starter's `src/App.auwla` flow
with the styling left in the starter.

```tsx
// src/App.auwla
import { addNote, getNotes } from '#server-functions';

export function App() {
  const notes = getNotes();
  let text = '';

  const form = $forms(async () => {
    const note = await addNote(text);
    text = '';
    return note;
  });

  function updateText(event: InputEvent) {
    text = (event.currentTarget as HTMLInputElement).value;
  }

  return (
    <main>
      <h1>"Notes"</h1>
      <form onSubmit={form.submit}>
        <input aria-label="New note" maxlength={200} value={text} onInput={updateText} />
        <button type="submit" disabled={form.pending}>"Add"</button>
      </form>

      for (const failure of form.errors) {
        <p role="alert">failure.message</p>
      }

      <ul>
        for (const note of notes) {
          <li key={note.id}>note.text</li>
        }
      </ul>
    </main>
  );
}
```

### Follow one write across two tabs

1. On the first request, the server reads the notes and renders the page. Once
   both tabs are running, each has a live subscription to the `['notes']` read.
2. Submit a note in the first tab. The server runs `addNote` and saves the note
   before the handler returns.
3. After the successful write, `updates` invalidates `['notes']`. That tells
   Auwla which read to run again. The write's return value is the new note, and
   the live read returns the updated list.
4. The new list reaches both subscriptions, including the tab that sent the
   write. Each tab updates its list through the existing `notes` binding.

Submit just spaces to see the other path. The handler returns `error()`, so the
form displays the message and the server skips invalidation. Changes made by
other programs need an [invalidation signal](#invalidate-from-another-handler).

## Match keys to changes

Keys can use the arguments, so only the right readers update:

```ts
export const getComments = define.function({
  async get({ services }, postId: number) {
    return services.database.comments(postId);
  },

  live: (_context, postId) => ['comments', postId],
});

export const addComment = define.function({
  async post({ services }, postId: number, text: string) {
    return services.database.addComment(postId, text);
  },

  updates: (_context, postId) => ['comments', postId],
});
```

Calling `addComment(42, 'Thanks!')` refreshes `getComments(42)`.
The sibling read `getComments(43)` keeps its current value.

Write `live` and `updates` after the function, as here. They take their arguments'
types from it, and TypeScript reads the definition from top to bottom. If one comes
first, the build tells you to move it.

Keys made of several parts are hierarchical. A change to `['comments', postId]`
refreshes that post's read and a broader `['comments']` read. Invalidating
`['comments']` also refreshes every active per-post read. Include the post or
account ID when the change affects only that group.

## Invalidate from another handler

To update live readers from somewhere else, such as a webhook or a background job,
call `define.invalidate`:

```ts
app.post('/api/import', (context) => {
  context.services.notes.add('Imported note');
  define.invalidate(['notes']);
  return { ok: true };
});
```

## When reading fails

If the live `get` throws, or the server is restarting and
answers 502, the page keeps the last value and `$track(notes).error` says what
went wrong. The browser asks again after 1 second, then 2, up to 30, until it
works, and then the error clears. An `error()` with a 4xx status, such as 401 or
404, is an answer, so the browser doesn't ask again.

What the function threw stays on the server. The browser gets `error.reference`, a
short id that is also in the server's log line, so a user's report leads to it. In
development, the browser console also shows what went wrong. With your own
`onError`, log `errorReference(error)` from `@auwla/server` to keep the link.

## Where updates come from

See [data another service changes](./server-integrations.md#data-another-service-changes)
for webhooks, change notifications, and scheduled checks. If you run several
server instances, see [how they share invalidations](./deploying.md#several-server-processes).

## Optimistic changes to live data

The [optimistic update](./data.md#optimistic-updates) in Data changed a value
while a write was pending. With live data, a refreshed list can arrive during
that same write and replace the temporary change. Pass the live read as
`source` to hold incoming updates until the write settles.

In the notes starter, install the helper and then use the app below in
`src/App.auwla`.

```bash
npm install @auwla/utils
```

The app uses the same `getNotes` and `addNote` functions. The service assigns
positive IDs, so the browser can use a negative ID for each temporary row.

```tsx
// src/App.auwla
import { Group } from '@auwla/data';
import { optimistic } from '@auwla/utils';
import { addNote, getNotes } from '#server-functions';

type Note = { id: number; text: string };

export function App() {
  const notes = getNotes();
  let nextDraftId = -1;
  let saving = false;
  let failure = '';

  const save = optimistic({
    source: notes,
    action: (draft: Note) => addNote(draft.text),

    apply(draft) {
      notes.unshift(draft);

      return () => {
        const index = notes.findIndex((note) => note.id === draft.id);
        if (index !== -1) {
          notes.splice(index, 1);
        }
      };
    },

    reconcile(saved, draft) {
      const index = notes.findIndex((note) => note.id === draft.id);
      if (index !== -1) {
        notes.splice(index, 1, saved);
      }
    },
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const text = String(new FormData(form).get('note') ?? '').trim();
    if (text === '' || saving) {
      return;
    }

    failure = '';
    saving = true;
    try {
      await save({ id: nextDraftId--, text });
      form.reset();
    } catch {
      failure = 'The note could not be saved.';
    } finally {
      saving = false;
    }
  }

  return (
    <Group pending={() => <p role="status">"Loading notes…"</p>}>
      <main suspend>
        <h1>"Notes"</h1>
        <form onSubmit={submit}>
          <input name="note" aria-label="New note" required />
          <button type="submit" disabled={saving}>"Add note"</button>
        </form>
        if (failure) {
          <p role="alert">failure</p>
        }
        <ul>
          for (const note of notes) {
            <li key={note.id}>note.text</li>
          }
        </ul>
      </main>
    </Group>
  );
}
```

When you add a note, the first tab immediately shows the draft. The other tab
gets the note when its live read refreshes. In the first tab, `reconcile`
replaces the draft with the saved note. If the write fails, the rollback
removes the draft. The live read can then apply the waiting updates.

If your page also changes a separate live summary, pass both reads as
`source: [notes, summary]`. For lists keyed by strings, `apply` and `reconcile`
also receive the per-request `operationId`, which you can use as the temporary
row's key.
