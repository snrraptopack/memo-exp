# Services

## Declare a service

A service is something your server functions share, like a database connection.
Put it in `server/services/` and explicitly export the `define.service()`
declaration from the file where you define it. Use a named export such as
`export const database = define.service(...)`. The compiler uses that export to
type `context.services`, and the name you pass to `define.service()` becomes
the property name.

```ts
// server/services/database.ts
import { define } from '../define';

type Note = {
  id: number;
  text: string;
  author: string;
};

export const database = define.service('database', () => {
  const notes: Note[] = [];

  return {
    list() {
      return notes;
    },

    add(text: string, author: string) {
      const note = { id: notes.length + 1, text, author };
      notes.push(note);
      return note;
    },
  };
});
```

The function runs once, the first time a request needs the service. It can be
`async`. Every handler then reads it as `context.services.database`, fully typed.
During `auwla dev`, editing a service file reloads that service and any services
that depend on it without restarting the dev server.

The notes functions in [Server functions](./server-functions.md#read-and-write-data)
use this service. Its array lives in one server process and resets when the
process restarts. Replace it with a database client when notes need to persist
or be visible across instances.

## Service dependencies

Keep each request's session in [`context.state`](./server-middleware.md#request-state).
A service factory runs outside the request. Read shared configuration from the
runtime, such as [Worker bindings](./deploying.md#cloudflare-workers). When one
service needs another, declare it in `dependencies` so it is ready for `create`.

```ts
// server/services/note-summary.ts
import { define } from '../define';
import { database } from './database';

export const noteSummary = define.service('noteSummary', {
  dependencies: { database },

  create({ database }) {
    return {
      count() {
        return database.list().length;
      },
    };
  },
});
```

`create` receives the ready database service. A handler can call
`context.services.noteSummary.count()`.
