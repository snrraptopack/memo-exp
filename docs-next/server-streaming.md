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
import { define } from '../define';

const history = new Map<string, string[]>();

export const joinChat = define.function({
  live: (_context, room: string) => ['chat', room],

  websocket({ state }, room: string) {
    if (!history.has(room)) {
      history.set(room, []);
    }
    const messages = history.get(room)!;

    return {
      initial: () => ({ room, messages }),

      async message(text: string) {
        const line = `${state.userName}: ${text}`;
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

Use `replyToSocket(value)` from `@auwla/server` when a handler needs to reply to
the sender alone.

In the browser, calling the function opens the connection:

```tsx
import { joinChat } from '#server-functions';

export function Chat() {
  const lines: string[] = [];
  const room = joinChat('lobby');
  const connection = $track(room);

  room.ready.then((initial) => {
    lines.push(...initial.messages);
  });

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

  function send(event: SubmitEvent) {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const text = String(new FormData(form).get('text') ?? '');
    room.send(text);
    form.reset();
  }

  return (
    <section>
      <p>"Connection: {connection.status}"</p>
      <ul>
        for (const [index, line] of lines.entries()) {
          <li key={index}>line</li>
        }
      </ul>
      <form onSubmit=send>
        <input name="text" />
        <button type="submit">"Send"</button>
      </form>
    </section>
  );
}
```

| On the connection | Meaning |
| --- | --- |
| `ready` | A promise of what `initial` returned |
| `send(value)` | Send a message. Returns a promise of the reply |
| `onMessage(fn)` | Run `fn` for every message from the room |
| `close()` | Leave the room |

`$track(room).status` is `'connecting'`, `'open'`, `'closed'` or `'error'`. If the
connection drops, it reconnects on its own, however long the server is away: it
waits a quarter of a second, then twice as long each time, up to 30 seconds. After
a reconnect, `onMessage` receives
a fresh copy of what `initial` returns, so the chat above replaces its lines when
it gets one.
