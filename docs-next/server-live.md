# Live data

Use a live read when a result should stay up to date after it first loads.
For progress from one operation, see [streaming results](./server-streaming.md#streaming-results).

## Define a live read

Give a `get` function a `live` key, and give the functions that change that data an
`updates` key. When an `updates` function succeeds, every browser showing the live
data gets the new value:

```ts
export const getNotes = define.function({
  async get({ services }) {
    return services.database.list();
  },

  live: () => ['notes'],
});

export const addNote = define.function({
  async post({ services, state }, text: string) {
    return services.database.add(text, state.userName);
  },

  updates: () => ['notes'],
});
```

The component doesn't change. `getNotes()` keeps a connection open and updates
`notes` whenever someone adds a note, in any browser.

## Match keys to changes

Keys can use the arguments, so only the right readers update:

```ts
export const getComments = define.function({
  async get({ services }, postId: number) {
    return services.database.comments(postId);
  },

  live: (_context, postId) => ['comments', postId],
});
```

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
  context.services.database.add('Imported note', 'System');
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
