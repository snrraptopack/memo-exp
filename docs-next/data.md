# Data

## Loading data

### Start with `fetch`

With browser `fetch`, the request gives you a promise for a `Response`. Check
the status, then read the body to get the user. This helper is ordinary
TypeScript.

```ts
// user.ts
export type User = {
  name: string;
  email: string;
};

export async function loadUser(url: string | URL): Promise<User> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`User request failed with status ${response.status}`);
  }

  return await response.json() as User;
}
```

An ordinary caller uses `const user = await loadUser('/api/me')` in browser
code. It then decides where to store the result and how to show loading or
failure. The `User` type describes the expected response. For runtime checks,
see [Validating responses](#validating-responses).

### Read the value with `$fetch`

For an HTTP read used in markup, `$fetch` lets you write `user.name` directly.
It gives you the parsed value. The parts that read it wait for the response.
Other markup can show immediately. `$fetch` is available without an import.

```tsx
import type { User } from './user';

export function Profile() {
  const user = $fetch<User>('/api/me');

  return (
    <section>
      <h1>"Profile"</h1>
      <p>user.name</p>
      <p>user.email</p>
    </section>
  );
}
```

### Add loading feedback with `Group`

The page can now display a profile, but readers need feedback while it loads.
`Group` supplies a `pending` component for the parts inside it that are waiting.
Here each value shows its placeholder until the same user response arrives.

```tsx
import { Group } from '@auwla/data';

type User = {
  name: string;
  email: string;
};

function Placeholder() {
  return <span class="placeholder">"…"</span>;
}

export function Profile() {
  const user = $fetch<User>('/api/me');

  return (
    <Group pending=Placeholder>
      <section>
        <h1>user.name</h1>
        <p>user.email</p>
      </section>
    </Group>
  );
}
```

`user` is the parsed JSON response. Its type comes from `$fetch<User>`. There's no
`.data`, no `await` and no loading flag to check.

### What shows while data loads

The `<section>` is on the page straight away. Each place that reads `user` shows
the `pending` component until the response arrives, so here a placeholder shows in
both the heading and the paragraph. When the data arrives, each placeholder is
replaced by its value.

This means a page can show its layout immediately and fill in each value as it
arrives. To show one placeholder for a whole section instead, add `suspend`:

```tsx
import { Group } from '@auwla/data';

export function Dashboard() {
  const profile = $fetch<{ name: string }>('/api/profile');
  const stats = $fetch<{ sales: number }>('/api/stats');

  return (
    <Group pending={() => <p role="status">"Loading dashboard…"</p>}>
      <section suspend>
        <h1>"Hello, {profile.name}"</h1>
        <p>"Sales today: {stats.sales}"</p>
      </section>
    </Group>
  );
}
```

With `suspend`, the section shows the pending component until **everything** it
reads has loaded, then appears all at once. `suspend` works on any element or
component. You can also put it on the `Group` itself: `<Group suspend>`.

For feedback while the router prepares a different page, use the
[navigation loading state](./routing.md#showing-that-a-page-is-loading).

After the first load, the content stays on the page while data refreshes.

The pending component is yours, so its markup is too. `role="status"` on it, as above,
makes a screen reader say "Loading dashboard…" when it appears.

### `Group`

`Group` adds nothing to the page. It only sets what to show while data is
pending and if it fails, for everything inside it:

- `pending`: a component, or a function returning markup.
- `error`: a component that receives `{ error, retry }`.

Both are optional. A `Group` inside another one replaces only the settings it
sets, and passes the rest down, including into child components in other files.
So one `Group` near the top of your app can set defaults for everything.

## Errors

```tsx
import { Group, type ErrorPolicyComponentProps } from '@auwla/data';

function Failed({ error, retry }: ErrorPolicyComponentProps) {
  return (
    <div class="error">
      <p>"Couldn't load the weather: {error.message}"</p>
      <button onClick=retry>"Try again"</button>
    </div>
  );
}

export function Weather() {
  const forecast = $fetch<{ summary: string }>('/api/weather');

  return (
    <Group pending={() => <p role="status">"Loading…"</p>} error=Failed>
      <p>forecast.summary</p>
    </Group>
  );
}
```

A failed request, including any response that isn't 2xx, shows the `error`
component where the data is read. `retry` sends the request again.

## Requests that depend on state

If the URL uses state, the request is sent again when that state changes:

```tsx
import { Group } from '@auwla/data';

type User = { name: string };

export function UserCard() {
  let id = 1;
  const user = $fetch<User>(`/api/users/${id}`);

  function next() {
    id++;
  }

  return (
    <section>
      <Group pending={() => <p role="status">"Loading…"</p>}>
        <h2>user.name</h2>
      </Group>
      <button onClick=next>"Next user"</button>
    </section>
  );
}
```

Pass `null` as the URL to hold off until you have what you need. While the URL is
`null`, nothing is sent and the value is `null`:

```tsx
type Order = { id: number; total: number };

export function Orders() {
  let customerId: number | null = null;
  const orders = $fetch<Order[]>(customerId === null ? null : `/api/orders?customer=${customerId}`);

  function choose() {
    customerId = 7;
  }

  return (
    <section>
      <button onClick=choose>"Show orders for customer 7"</button>
      if (orders === null) {
        <p>"Pick a customer."</p>
      } else {
        <p>"{orders.length} orders"</p>
      }
    </section>
  );
}
```

One request can also depend on another. In `$fetch(`/api/comments/${article.slug}`)`
the comments request waits until `article` has loaded.

## Sharing data

Call `$fetch` at the top of a module to share the data between components:

```ts
// session.ts
export const currentUser = $fetch<User>('/api/session');
```

Every component that imports `currentUser` uses the same data. The request starts
the first time something reads it. Identical `GET` requests that are in flight at
the same time are sent only once.

## Changing loaded data

Loaded data is yours to change. Edit it like any other object, and the page
updates. No request is sent:

```tsx
type Story = { id: number; title: string; votes: number };

export function Stories() {
  const stories = $fetch<Story[]>('/api/stories');

  function upvote(story: Story) {
    story.votes++;
  }

  return (
    <ul>
      for (const story of stories) {
        <li key={story.id}>
          "{story.title} ({story.votes})"
          <button onClick=(() => upvote(story))>"▲"</button>
        </li>
      }
    </ul>
  );
}
```

## Request status with `$track`

`$track` gives you the state of a request when you need more than pending or
error, for example to show that data is refreshing:

```tsx
import { Group } from '@auwla/data';

export function Rates() {
  const rates = $fetch<{ usd: number }>('/api/rates');
  const request = $track(rates);

  function reload() {
    request.refresh();
  }

  return (
    <Group pending={() => <p role="status">"Loading…"</p>}>
      <section>
        <p>"1 USD = {rates.usd} GHS"</p>
        <button onClick=reload disabled={request.refreshing}>
          request.refreshing ? "Updating…" : "Update"
        </button>
      </section>
    </Group>
  );
}
```

While the request reloads, the old rate stays on screen.

| Property | Meaning |
| --- | --- |
| `status` | `'idle'`, `'pending'`, `'success'` or `'error'` |
| `pending` | Waiting for the first value |
| `refreshing` | Reloading, with the previous value still shown |
| `error` | The error, or `null` |
| `refresh()` | Send the request again |
| `abort()` | Cancel the request |
| `onSuccess(fn)` | Run `fn` once when this request succeeds |
| `onError(fn)` | Run `fn` once when this request fails |

`@auwla/utils` has shortcuts for the common ones: `pending(rates)`,
`refreshing(rates)`, `status(rates)` and `error(rates)`.

### Data that shouldn't hold up the page

Some data is a detail: an unread count in the menu, the user's name in the header,
the options of a select. Waiting for it would put a placeholder there, or hold up a
whole `suspend` section. Check the status first and use a fallback until it
arrives:

```tsx
const notices = getNotifications();
const unread = $track(notices).status === 'success'
  ? notices.filter(notice => !notice.read).length
  : 0;
```

`notices` is read only once it has loaded, so nothing waits. `unread` is `0` until
then, and updates like any computed value.

Use this for details only. For the content a page is about, a `Group` shows one
clear loading state instead of numbers that change a moment after the page appears.

## Any promise with `$read`

`$read` turns any promise into a value that works like `$fetch`'s. Use it with
the `loadUser` helper from [Start with `fetch`](#start-with-fetch), or with a
library that already returns a promise. This example takes a URL from its caller.
Pass an absolute URL when the helper also runs during server rendering.

```tsx
import { Group } from '@auwla/data';
import { loadUser } from './user';

export function UserCard({ url }: { url: string }) {
  const user = $read(loadUser(url));

  return (
    <Group pending={() => <p role="status">"Loading profile…"</p>}>
      <p>user.name</p>
    </Group>
  );
}
```

`Group`, `suspend` and `$track` all work with it.

## Sending data

`$fetch` with a method other than `GET` returns a promise. `await` it in your
handler:

```tsx
type Todo = { id: number; title: string };

export function Todos() {
  const todos = $fetch<Todo[]>('/api/todos');
  let saving = false;

  async function add() {
    saving = true;

    const created = await $fetch<Todo>('/api/todos', {
      method: 'POST',
      body: { title: 'New todo' },
    });

    todos.push(created);
    saving = false;
  }

  return (
    <section>
      <ul>
        for (const todo of todos) {
          <li key={todo.id}>todo.title</li>
        }
      </ul>
      <button onClick=add disabled={saving}>saving ? "Saving…" : "Add todo"</button>
    </section>
  );
}
```

An object `body` is sent as JSON. `POST`, `PUT`, `PATCH` and `DELETE` requests are
never merged, so two clicks send two requests. Disable the button while saving if
that matters.

## Forms with `$forms`

`$forms` works with client callbacks and with generated server functions.

### Submit to a server function

Pass a POST server function from `#server-functions` directly as the action for
a browser-native submit. The function can take an `input` schema or no arguments.

```tsx
<form action={saveProfile}>
  <input name="name" required />
  <button type="submit">Save profile</button>
</form>
```

Wrap the same function in `$forms` to display errors and success in the form
and to submit in place once JavaScript loads.

```tsx
import { saveProfile } from '#server-functions';

export function Profile() {
  const form = $forms(saveProfile);

  return (
    <form action={form}>
      <input name="name" value={form.values.name ?? ''} required />
      <button type="submit" disabled={form.pending}>
        {form.pending ? 'Saving…' : 'Save profile'}
      </button>
      {form.errors.map(error => <p role="alert">{error.message}</p>)}
      {form.hasResult && <p role="status">Profile saved.</p>}
    </form>
  );
}
```

When the function refuses with `error()`, the body you gave it comes with the error,
typed, as `data`, and the status as `status`:

```ts
// server/functions/accounts.ts
export const signUp = define.function({
  input: z.object({ email: z.string() }),
  async post({ services }, { email }) {
    if (await services.accounts.exists(email)) {
      return error({ message: 'That email is taken', invalidFields: ['email'] }, { status: 409 });
    }
    return await services.accounts.create(email);
  },
});
```

```tsx
const form = $forms(signUp);
const refused = (field: string) => form.errors.some((error) =>
  error.kind === 'submit' && error.data !== undefined && error.data.invalidFields.includes(field));

<input name="email" aria-invalid={refused('email') ? 'true' : undefined} />
```

`data` has the type of every body the function passes to `error()`, as JSON brings it,
so a typo in `invalidFields` is a type error. It is there whether the form was sent by
the browser or without JavaScript.

An `app.ssr()` document can submit either form before JavaScript loads. Both
submissions run the server function's middleware and validate the same input.
Schema issues appear in `form.errors` with `kind: 'parse'` and the field's
`path`. Form controls send strings, repeated names send arrays, and a file
input uses `enctype="multipart/form-data"` for native submissions.

**Files.** This is how a server function receives a file. A file input's value
reaches the function as a `File`, with its `name`, `type` and contents:

```ts
export const uploadPhoto = define.function({
  input: z.object({ caption: z.string(), photo: z.instanceof(File) }),

  async post({ services }, { caption, photo }) {
    await services.photos.save(caption, photo.name, await photo.arrayBuffer());
    return { saved: photo.name };
  },
});
```

```tsx
<form action={$forms(uploadPhoto)} enctype="multipart/form-data">
  <input name="caption" />
  <input name="photo" type="file" accept="image/*" />
  <button type="submit">"Upload"</button>
</form>
```

A request larger than 10 MB answers 413, and `form.errors` says so. Change the
limit for the whole app with `serve({ define, maxBodySize: '25mb' })`.

`form.values.name` gives you the submitted text when you want to show it again.
Only fields the component reads during SSR are passed into its hydration
payload. A successful native submit with a
direct server function redirects back to the document by default. A stateful
form renders the submitted result, and a redirect returned by the function
navigates the browser in either mode.

### Submit with a callback

`$forms` wraps a function that sends a form. It tracks whether it's sending and
collects errors:

```tsx
export function Contact() {
  const form = $forms((fields: FormData) => {
    return $fetch<{ ok: true }>('/api/contact', {
      method: 'POST',
      body: { message: String(fields.get('message')) },
    });
  });

  function send(event: SubmitEvent) {
    form.submit(event);
  }

  return (
    <form onSubmit=send>
      <textarea name="message" />
      <button type="submit" disabled={form.pending}>
        form.pending ? "Sending…" : "Send"
      </button>

      for (const error of form.errors) {
        <p class="error">error.message</p>
      }

      if (form.hasResult) {
        <p>"Thanks, we got your message."</p>
      }
    </form>
  );
}
```

`form.submit(event)` stops the page from reloading, reads the form's fields and
calls your function with them.

| Property | Meaning |
| --- | --- |
| `pending` | The form is being sent |
| `errors` | A list of errors from the last attempt. Each has a `message`; a schema's has the field's `path`; one from `error()` has its `status` and its body as `data`, typed from the server function |
| `hasResult` | The last attempt succeeded |
| `result` | What your function returned |

To validate fields before sending, pass a schema. Any library that follows
[Standard Schema](https://standardschema.dev) works, including Zod, Valibot and
ArkType:

```tsx
import { z } from 'zod';

const JoinSchema = z.object({
  email: z.string().email('Enter a valid email.'),
});

export function Join() {
  const form = $forms({
    schema: JoinSchema,
    action: (fields) => {
      return $fetch('/api/join', { method: 'POST', body: fields });
    },
  });

  // ...
}
```

If validation fails, nothing is sent, and `form.errors` holds the problems with
`kind: 'parse'`. Errors from sending have `kind: 'submit'`.

## Optimistic updates

`$fetch` or `$read` provides the data on screen. A write still takes time to
reach the server. `optimistic` from `@auwla/utils` lets you change the visible
value while a fresh request is in progress. It uses the request's result to
confirm the change or run its rollback.

Here a `GET` returns `{ likes }` for the current post. The `POST` returns the
same shape with the saved count. The button shows the updated count immediately.

```tsx
import { Group } from '@auwla/data';
import { optimistic } from '@auwla/utils';

export function LikeButton({ postId }: { postId: number }) {
  const post = $fetch<{ likes: number }>(`/api/posts/${postId}`);
  let saving = false;
  let failure = '';

  const like = optimistic({
    action: () => {
      return $fetch<{ likes: number }>(`/api/posts/${postId}/like`, { method: 'POST' });
    },

    apply() {
      post.likes++;

      return () => {
        post.likes--;
      };
    },

    reconcile(saved) {
      post.likes = saved.likes;
    },
  });

  async function handleClick() {
    saving = true;
    failure = '';
    await like(undefined).catch(() => {
      failure = 'The like could not be saved.';
    });
    saving = false;
  }

  return (
    <Group pending={() => <p role="status">"Loading likes…"</p>}>
      <div suspend>
        <button onClick={handleClick} disabled={saving}>"Like ({post.likes})"</button>
        if (failure) {
          <p role="alert">failure</p>
        }
      </div>
    </Group>
  );
}
```

- `action` sends the request.
- `apply` makes the change now, and returns a function that undoes it.
- `reconcile` runs when the request succeeds, with the server's response.

Whatever you pass to `like(...)` is given to all three.

The initial value can come from `$read(loadPost(url))` if you already have a
promise-based loader. `action` can also return a fresh promise from an SDK or
a write server function. `optimistic` tracks that promise using `$read` so it
can run the same confirmation or rollback.

### Optimistic changes to live data

When the change goes into data that is `live`, the server's own update can arrive
while your request is still out. Without care, it would replace your optimistic row
with a list that doesn't have it yet, then put it back. Name the live values in
`source`, and they hold their updates until the server confirms your change:

```tsx
import { Group } from '@auwla/data';
import { optimistic } from '@auwla/utils';
import { getNotes, getSummary, postNote } from '#server-functions';

export function Notes({ expeditionId }: { expeditionId: string }) {
  const notes = getNotes(expeditionId);
  const summary = getSummary(expeditionId);
  let saving = false;
  let failure = '';

  const addNote = optimistic({
    source: [notes, summary],
    action: (text: string) => postNote(expeditionId, text),

    apply(text, operationId) {
      notes.push({ id: operationId, text });
      summary.count++;

      return () => {
        const index = notes.findIndex((note) => note.id === operationId);
        if (index !== -1) {
          notes.splice(index, 1);
        }
        summary.count--;
      };
    },

    reconcile(saved, _text, operationId) {
      const index = notes.findIndex((note) => note.id === operationId);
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
    await addNote(text).then(() => form.reset(), () => {
      failure = 'The note could not be saved.';
    });
    saving = false;
  }

  return (
    <Group pending={() => <p role="status">"Loading notes…"</p>}>
      <section suspend>
        <h2>"Notes ({summary.count})"</h2>
        <ul>
          for (const note of notes) {
            <li key={note.id}>note.text</li>
          }
        </ul>
        <form onSubmit={submit}>
          <input name="note" aria-label="New note" required />
          <button type="submit" disabled={saving}>"Add note"</button>
        </form>
        if (failure) {
          <p role="alert">failure</p>
        }
      </section>
    </Group>
  );
}
```

`getNotes` and `getSummary` are `live`, and `postNote` has a matching `updates` key.
In this example, note IDs are strings and the summary returns `{ count }`.
While the note is saving, other changes still reach these values, but they wait.
When the server confirms the note, they're applied in order, and the note appears
once. If the request fails, the rollback runs and the waiting updates are applied.

`apply` gets an `operationId` to use as the row's temporary id, so `reconcile` and
the rollback can find the row again.

## Validating responses

Pass a schema as `validate` to check a response at runtime. Its type is inferred
from the schema:

```ts
import { z } from 'zod';

const PriceSchema = z.object({
  amount: z.number(),
});

const price = $fetch('/api/price', { validate: PriceSchema });
```

A response that doesn't match is treated as an error, and shows the `Group`'s
`error` component.

## Request options

`$fetch(url, options)` accepts:

| Option | Meaning |
| --- | --- |
| `method` | `'GET'` by default |
| `body` | An object (sent as JSON), `FormData`, a string or other body |
| `query` | Query parameters as an object |
| `headers` | Request headers |
| `validate` | A schema to check the response |
| `signal` | An `AbortSignal` |
| `key` | Your own cache key for the request |
| `cache` | How long to keep the response. See the [reference](./reference/data.md) |

## Calling your own server

If your app has a server, you can skip writing URLs. Server functions let you
call server code as if it were a local function, and they work with everything on
this page. See [Server functions](./server-functions.md).
