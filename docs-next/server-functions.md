# Server functions

Each file in `server/functions` exports functions made with `define.function`. The
handler you define determines how callers receive the result.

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

Import them in a component from `#server-functions`, and call them:

```tsx
import { Group } from '@auwla/data';
import { getNotes, addNote } from '#server-functions';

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

A file in `server/functions` can export server functions and an optional
`middleware` array. Put other runtime exports in a separate module under `server/`.

## Forms

For a form with fields, a `post` function can receive a single object through
an `input` schema. Here the schema trims the note text and requires at least
one character before the function saves it.

```ts
// server/functions/create-note.ts
import { z } from 'zod';
import { define } from '../define';

export const createNote = define.function({
  input: z.object({ text: z.string().trim().min(1) }),

  async post({ services, state }, { text }) {
    return services.database.add(text, state.userName);
  },
});
```

In a component, import `createNote` from `#server-functions` and use
`<form action={createNote}>` for a native submission. Use
`<form action={$forms(createNote)}>` to submit in place once JavaScript is
ready and show pending state or validation errors. A `post` that takes only
the context also works as a form action.

For a function with positional parameters, read the fields in a `$forms`
callback and call the function there, as the notes example does. See
[submitting to a server function](./data.md#submit-to-a-server-function)
for file uploads and field errors.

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
| `state` | The per-request state from `serve({ state })` and your middleware |
| `services` | Your [shared services](./server-services.md) |
| `platform` | Runtime extras, like a Cloudflare Worker's `env` |
| `requestId` | The request's id, to put in your logs ([Server tracing](./server-tracing.md)) |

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
