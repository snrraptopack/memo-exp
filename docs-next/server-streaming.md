# Streaming and WebSockets

Use a result stream to show progress from one request. Use a WebSocket when
the browser also needs to send messages over an open connection. For HTML sent
in stages on first load, see [server rendering](./server-rendering.md#render-modes).

## Streaming results

Write a `get` function as an async generator to send several values over time. The
browser's value changes to each one as it arrives:

```ts
export const buildReport = define.function({
  async *get() {
    yield { step: 'Collecting data', done: false };
    await collect();

    yield { step: 'Adding up totals', done: false };
    await total();

    yield { step: 'Finished', done: true };
  },
});
```

```tsx
import { buildReport } from '#server-functions';

export function ReportProgress() {
  const report = buildReport();

  return <p>report.step</p>;
}
```

A generator can also use `post`, `put`, `patch` or `delete` when producing the
result starts a write. Its caller reads each yielded value as it arrives. For a
read that should rerun after later changes, use [live data](./server-live.md).

## WebSockets

For two-way, real-time features like chat or cursors, use a `websocket` function.
Everyone who joins with the same `live` key shares a room:

```ts
// server/functions/chat.ts
import { replyToSocket } from '@auwla/server';
import { define } from '../define';

const history = new Map<string, string[]>();

export const joinChat = define.function({
  live: (_context, room: string) => ['chat', room],

  websocket(_context, room: string) {
    if (!history.has(room)) {
      history.set(room, []);
    }
    const messages = history.get(room)!;

    return {
      initial: () => ({ room, messages }),

      async message(text: string) {
        if (typeof text !== 'string' || text.trim() === '') {
          return replyToSocket({ error: 'Write a message first.' });
        }

        const line = text.trim();
        messages.push(line);
        return line;
      },
    };
  },
});
```

- `initial` is sent to each person when they join.
- `message` runs when someone sends something. What it returns is sent to everyone
  in the room, the sender included.
- An optional `close` runs when someone leaves. What it returns is sent to the
  others.
- Return `error(body, { status })` from `websocket` to reject an unauthorized or
  invalid upgrade without changing the client socket's TypeScript type.

The compiler gives the browser a `joinChat` import in `#server-functions`.
Calling `joinChat('lobby')` starts a WebSocket connection to the server and
selects the `['chat', 'lobby']` room. `room.ready` resolves with the initial
snapshot. This component renders snapshots and broadcasts through one
`onMessage` handler. Pass `send` to `$forms` so the form reads the fields,
tracks the pending acknowledgement, and shows submission errors.

```auwla
// src/Chat.auwla
import { joinChat } from '#server-functions';

export function Chat() {
  const lines: string[] = [];
  const room = joinChat('lobby');
  const connection = $track(room);
  let formElement: HTMLFormElement | undefined;

  room.onMessage((event) => {
    if (typeof event === 'string') {
      lines.push(event);
    } else {
      lines.splice(0, lines.length, ...event.messages);
    }
  });

  $cleanup(() => {
    room.close();
  });

  async function send(fields: FormData) {
    const text = String(fields.get('text') ?? '');
    const reply = await room.send(text);

    if (typeof reply !== 'string') {
      throw new Error(reply.error);
    }

    formElement?.reset();
  }

  const form = $forms(send);

  return (
    <section>
      <p>"Connection: {connection.status}"</p>
      <ul>
        for (const [index, line] of lines.entries()) {
          <li key=index>line</li>
        }
      </ul>
      <form ref=formElement onSubmit={form.submit}>
        <input name="text" />
        <button type="submit" disabled=(form.pending || connection.status !== 'open')>
          form.pending ? 'Sending…' : 'Send'
        </button>
        for (const failure of form.errors) {
          <p role="alert">failure.message</p>
        }
      </form>
    </section>
  );
}
```

Import `Chat` from `./Chat.auwla` in the starter's `src/App.auwla` and return
`<Chat />`. Open the app in two tabs joined to `lobby`. Send `Hello` in
the first tab. The server saves it and returns a string, so both tabs receive
the line through `onMessage`. The first tab also gets the string back from
`await room.send(text)` and resets its form. The list is updated in `onMessage`.

Send a blank message. The server returns `replyToSocket({ error: ... })`, and
only the caller receives the object as the result of `send`. The form callback
throws that message so it appears in `form.errors`. Neither tab gets a room
message from that reply.

| On the connection | Meaning |
| --- | --- |
| `ready` | A promise of what `initial` returned |
| `send(value)` | Send a message. Returns a promise of the reply |
| `onMessage(fn)` | Run `fn` for the initial snapshot, reconnect snapshots, and room broadcasts |
| `close()` | Leave the room |

`$track(room).status` is `'connecting'`, `'open'`, `'closed'` or `'error'`.

- **First connection** — Auwla retries up to five times if the connection
  drops before the first snapshot. It also retries if the snapshot never
  arrives. The first attempt allows 10 seconds for the snapshot and later
  attempts allow up to a minute. `room.ready` stays pending through retries
  and rejects if they run out.
- **Reconnecting** — After the first snapshot, Auwla keeps trying for as long
  as the server is away. Retry delays start at a quarter of a second and
  double up to 30 seconds. Each reconnect sends a fresh snapshot to `onMessage`.
  Calling `room.close()`, a normal close (1000), or a policy refusal (1008)
  stops retries at any stage.
- **Stable arguments:** When a component calls `joinChat(roomId)` reactively
  (for example, derived from a route or state value), Auwla keeps the open
  socket if the arguments stay equal, and switches sockets only when they
  change.
- **Early listeners and sends:** If the `initial` snapshot arrives before your
  first `onMessage` listener is registered (for instance inside an `$effect`),
  that listener still receives it. `send()` calls made while `status` is
  `'connecting'` wait up to five seconds for the socket to become ready.
  If a connection drops after sending an edit, its promise rejects. Auwla
  never automatically repeats an edit the server may already have applied.

The chat keeps its history in the server's memory, which is enough for one server
process. If your app runs as several instances, keep the history in a database and see
[Several server instances](./server-instances.md) so broadcasts reach members on every
instance.
