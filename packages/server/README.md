# @auwla/server

The server of [Auwla](https://auwla.dev) apps: functions you call from a component as if they were local, pages
rendered before they reach the browser, and data that stays up to date in every open tab.

```ts
// server/functions/notes.ts
import { define } from '../define';

export const getNotes = define.function({
  live: () => ['notes'],
  async get({ services }) {
    return services.database.list();
  },
});

export const addNote = define.function({
  updates: () => ['notes'],
  async post({ services }, text: string) {
    return services.database.add(text);
  },
});
```

```auwla
// src/Notes.auwla
import { getNotes, addNote } from '#server-functions/notes';

export function Notes() {
  const notes = getNotes();
  return (
    <section>
      for (const note of notes) { <p key={note.id}>note.text</p> }
      <button @click={addNote('Hello')}>"Add"</button>
    </section>
  );
}
```

The types go from the server to the page, and the server's code stays out of the browser.

It also has middleware, cookies, services such as a database, WebSockets, and your own HTTP routes. It runs on Node, Bun,
Cloudflare Workers and Vercel, by itself or inside another server such as Hono.

- [Server](https://auwla.dev/docs/server)
- [Server functions](https://auwla.dev/docs/server-functions)
- [Live data](https://auwla.dev/docs/server-live)
- [Server reference](https://auwla.dev/docs/reference/server)
