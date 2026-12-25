# Server functions

Each file in `server/functions` exports functions made with `define.function`. The
handler you define determines how callers receive the result.

Declare HTTP server-function handlers with `async`, even when they return a value
without awaiting anything. To yield results as they become available, use an async
generator such as `async *get`. Key functions such as `live` and `updates` run
synchronously.

| To do this | Define this handler |
| --- | --- |
| Read a value | `async get` |
| Send a write and await its result | `async post`, `async put`, `async patch` or `async delete` |
| Keep a read up to date after writes | `async get` with [a `live` key](./server-live.md) |
| Send a series of values from one operation | An [async generator handler](./server-streaming.md#streaming-results) |
| Open a two-way room | A [`websocket` handler](./server-streaming.md#websockets) with a `live` room key |
| Return a component as markup | Return [`page(<Component />)`](./server-components.md) from a handler |

## Read and write data

The read lists notes. The write adds one under the name in request state. Both
use the [database service](./server-services.md) from the same app as
[the server entry](./server.md#the-server-entry).

```ts
// server/functions/notes.ts
import { error } from '@auwla/server';
import { define } from '../define';

export const getNotes = define.function({
  async get({ services }) {
    return services.database.list();
  },
});

export const addNote = define.function({
  async post({ services, state }, text: string) {
    if (text.trim() === '') {
      return error({ message: 'A note needs some text.' }, { status: 400 });
    }

    return services.database.add(text, state.userName);
  },
});
```

Import them in a component from `#server-functions/notes` (matching the file's
path under `server/functions/`), and call them:

```tsx
import { Group } from '@auwla/data';
import { getNotes, addNote } from '#server-functions/notes';

export function App() {
  const notes = getNotes();

  const form = $forms((fields: FormData) => {
    return addNote(String(fields.get('text') ?? ''));
  });

  function save(event: SubmitEvent) {
    form.submit(event);
  }

  return (
    <main>
      <h1>"Notes"</h1>

      <Group pending={() => <p role="status">"Loading…"</p>}>
        <ul>
          for (const note of notes) {
            <li key={note.id}>"{note.text} — {note.author}"</li>
          }
        </ul>
      </Group>

      <form onSubmit=save>
        <input name="text" placeholder="New note" />
        <button type="submit" disabled={form.pending}>"Add"</button>
      </form>

      for (const error of form.errors) {
        <p class="error">error.message</p>
      }
    </main>
  );
}
```

In the browser, `getNotes()` and `addNote()` send HTTP requests. Each function gets
its own endpoint, `/_fn/<file>/<name>`, for example `/_fn/notes/getNotes`. During
server rendering, the call runs directly, with no network request.

Server functions behave like `$fetch`:

- A `get` function returns the value itself, and works with `Group`, `suspend` and
  `$track`. See [Data](./data.md).
- Ordinary writes return a promise. `await` it in a handler, or call it from a
  `$forms` callback as above.

The types flow through: `notes` has the type `getNotes` returns on the server, and
TypeScript checks the arguments you pass.

## Arguments and validation

The first parameter is always the request context. Your own parameters come after
it, and are what you pass from the browser.

- Positional `get` arguments travel in the URL. Use `string`, `number`,
  `boolean`, or arrays of these types.
- Positional write arguments travel as JSON in the request body.
- With an `input` schema, the function takes one input after the context. The
  browser passes the schema's input type and the handler receives its validated
  output. A `get` still sends the input in the URL.
- Your own routes, such as `app.post`, take
  [schemas of their own](./server-integrations.md#checking-what-a-route-is-sent).

A file in `server/functions` can export server functions and an optional
`middleware` array. Put other runtime exports in a separate module under `server/`.

## Forms

For a form with fields, a `post` function can receive a single object through
an `input` schema. Here the schema trims the note text and requires at least
one character before the function saves it.

```ts
// server/functions/create-note.ts
import { z } from 'zod';
import { error } from '@auwla/server';
import { define } from '../define';

export const createNote = define.function({
  input: z.object({ text: z.string().trim().min(1) }),

  async post({ services, state }, { text }) {
    if (text.length > 200) {
      return error({ message: 'Keep it under 200 characters.', field: 'text' }, { status: 422 });
    }

    return services.database.add(text, state.userName);
  },
});
```

Use `<form action=createNote>` for a native submission. For a form that
submits in place once JavaScript loads, pass `createNote` directly to `$forms`
and use its result as the action.

```auwla
import { createNote } from '#server-functions';

export function NoteForm() {
  const form = $forms(createNote);
  const refusedText = form.errors.some((failure) =>
    failure.kind === 'submit' && failure.data?.field === 'text');

  return (
    <form action=form>
      <label>
        "Note"
        <input name="text" value={form.values.text ?? ''} aria-invalid=refusedText required />
      </label>
      <button type="submit" disabled={form.pending}>
        form.pending ? "Saving…" : "Save note"
      </button>
      for (const failure of form.errors) {
        <p role="alert">failure.message</p>
      }
      if (form.hasResult) {
        <p role="status">"Note saved."</p>
      }
    </form>
  );
}
```

`form.values.text` is the submitted text. When the handler returns `error()`,
`form.errors` includes a `'submit'` error with its HTTP `status` and a typed
`data` property. Here `data.field` comes from the object passed to `error()`.
Schema failures use `kind: 'parse'` and can include the field's `path`.

A `post` that takes only the context also works as a form action. For a
function with positional parameters, read the fields in a `$forms` callback
and call the function there, as the first notes example does. See
[Forms before JavaScript loads](./server-rendering.md#forms-before-javascript-loads)
for native submission behavior on rendered pages.

### File uploads

Form controls send strings or files. Repeated names send arrays. Match a file
input with a `File` in the schema and set `enctype="multipart/form-data"` so
the browser sends it in a native submission.

```ts
// server/functions/upload-photo.ts
import { z } from 'zod';
import { define } from '../define';

export const uploadPhoto = define.function({
  input: z.object({ caption: z.string(), photo: z.instanceof(File) }),

  async post({ services }, { caption, photo }) {
    await services.photos.save(caption, photo.name, await photo.arrayBuffer());
    return { saved: photo.name };
  },
});
```

```auwla
import { uploadPhoto } from '#server-functions';

export function PhotoForm() {
  const form = $forms(uploadPhoto);

  return (
    <form action=form enctype="multipart/form-data">
      <input name="caption" aria-label="Caption" />
      <input name="photo" aria-label="Photo" type="file" accept="image/*" required />
      <button type="submit" disabled={form.pending}>"Upload"</button>
      for (const failure of form.errors) {
        <p role="alert">failure.message</p>
      }
    </form>
  );
}
```

The `File` provides the name, media type and contents. A request larger than
10 MB gets a 413 response, which appears in `form.errors`. You can change the
app-wide limit with `serve({ define, maxBodySize: '25mb' })`.

### Sending files and blobs from code

When an upload comes from browser code—a voice note from `MediaRecorder`, a
pasted image, drag-and-drop, or a cropped canvas—pass the `File` or `Blob`
directly to any `post`, `put`, `patch` or `delete` server function. It works as
a positional parameter, inside an array, or inside an object validated by an
`input` schema:

```ts
// server/functions/media.ts
import { error } from '@auwla/server';
import { define } from '../define';

export const uploadVoiceNote = define.function({
  async post({ services, state }, roomId: string, durationMs: number, clip: Blob) {
    if (!state.user) return error({ message: 'Sign in first' }, { status: 401 });

    const key = `voice/${roomId}/${crypto.randomUUID()}.webm`;
    const url = await services.media.save(key, clip);
    return { url, durationMs };
  },
  updates: (_context, roomId) => ['messages', roomId],
});
```

```auwla
import { uploadVoiceNote } from '#server-functions';

export function VoiceNote({ roomId }: { roomId: string }) {
  let uploading = false;

  async function saveClip(blob: Blob, durationMs: number) {
    uploading = true;
    await uploadVoiceNote(roomId, durationMs, blob);
    uploading = false;
  }

  return (
    <button disabled=uploading onClick={() => saveClip(new Blob(['...'], { type: 'audio/webm' }), 1200)}>
      uploading ? "Uploading…" : "Send voice note"
    </button>
  );
}
```

When a call includes a `File` or `Blob`, Auwla automatically encodes the request
as multipart `FormData` and restores the binary parts on the server while
keeping numbers, booleans, arrays and nested objects typed. Calls without binary
values continue to send plain JSON.

`get` and `websocket` server functions cannot take files or blobs because their
arguments travel in the URL. The same `maxBodySize` limit (`10mb` by default)
applies to multipart calls.

## What the browser receives

A result travels as JSON, and its type in the browser says what JSON makes of it.
A `Date` arrives as a string (`createdAt` is a `string` there, so call
`new Date(createdAt)` where you need one), and so does anything with a `toJSON`
method, such as a `URL`.

Some values JSON would send without part of them: a `Map` or a `Set` (it becomes
`{}`), a file, a function, or a class whose getters hold the data. In development
such a result fails, and the message names the function, where the value is
(`result.orders[0].tags`) and what to send instead, such as `[...set]`. In
production it is sent as JSON makes it. A `Response` or a `ReadableStream` you
return is sent as it is.

## The context

| Property | Contents |
| --- | --- |
| `request` | The `Request` |
| `url` | The request URL |
| `state` | The per-request state from `serve({ state })`, your middleware and your [guards](./server-middleware.md#guards) |
| `services` | Your [shared services](./server-services.md) |
| `platform` | Runtime extras, like a Cloudflare Worker's `env` |
| `requestId` | The request's id, to put in your logs ([Server tracing](./server-tracing.md)) |

Pass the context itself to your helpers, not a copy of it. `url` and `requestId` are made
when you read them, so a copy has neither, and TypeScript doesn't warn about it:

```ts
const copy = { ...context };
copy.url; // undefined

const { url, requestId } = context; // works
audit(context); // works
audit({ ...context, url: context.url, requestId: context.requestId }); // a copy with both
```

## Errors

Return `error(body, { status })` to answer with an error status. If the body has a
`message`, the browser shows it as the error's message. In the example above,
`form.errors` shows "A note needs some text."

A thrown error answers `500 Internal Server Error`, and its message isn't sent to
the browser.

Use `error()` rather than `json()` for failures. `json(body, { status: 400 })` fails
too, but TypeScript counts its body as a result, so every caller has to check for
it. `error()` keeps it out of the function's type.

## Work after the response

Some work shouldn't make the browser wait: a receipt to email, an event to log, a
cache to warm. Give it to `after()`, and it runs once your function has answered:

```ts
import { after } from '@auwla/server';
import { z } from 'zod';
import { define } from '../define';

export const placeOrder = define.function({
  input: z.object({ item: z.string() }),
  async post({ services }, { item }) {
    const order = await services.orders.place(item);
    after(() => services.mail.sendReceipt(order));
    return order;
  },
});
```

On Cloudflare, Auwla hands the work to the Worker's `waitUntil`. On Bun and Node,
graceful shutdown waits up to `shutdownTimeout`. A failure is logged, since the
browser already has its answer. The answer's headers and cookies are sent by then,
so the work can't change them. You can also use `after` in middleware and your own
routes. In a [job](./server-integrations.md#jobs-on-a-schedule) outside a request,
it starts at once.
