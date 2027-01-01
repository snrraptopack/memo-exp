# Best practices

Short rules for writing Auwla code that stays easy to read and change. Each rule
links to the guide that explains it.

Most of these come from one idea: Auwla is not React. Variables are state, objects
can be changed in place, and computed values stay up to date on their own. Code
that works around those things still runs, but it's longer than it needs to be.

## Rules for your `AGENTS.md`

Copy this block into an Auwla app's `AGENTS.md`.

```markdown
## Writing Auwla code

1. **Read the guide before you implement.** Read the Auwla docs for the
   feature you’re building. Check what the framework already handles and
   use its API directly. If the docs leave a behavior unclear, inspect the
   installed API or make a small reproduction before adding a helper.

2. **Write code people can read.** Use descriptive names, one statement per
   line, and blank lines between logical steps. Write `if`, `else`, and loop
   bodies as full blocks. Give multi-step event handlers names and keep them
   above the markup. Use named steps for logic that would otherwise need
   nested ternaries. Put `<style>` blocks after the component code.

3. **Organize the app by feature.** Keep a feature’s components, state, and
   helpers together. Give each component a clear responsibility and each
   substantial component its own file. Keep the root focused on composing
   routes and layouts. Move validation, parsing, and reusable calculations
   into `.ts` files alongside the feature that uses them.

4. **Keep state with its owner.** Use ordinary `let` and `const`. Group
   fields that belong to the same part of the feature. Update owned objects
   and arrays in place. Declare derived values as calculations, read route
   state from the router, and use `$effect` for side effects such as writing
   to storage or connecting a browser API. Clean up listeners and resources
   with the component that owns them.

5. **Use Auwla’s markup conventions.** In `.auwla` files, quote literal text,
   write child values bare, bind inputs with `bind=value`, and use `@event`
   modifiers with bare names for single-name handlers such as `@click=save`.
   Use `if` and `for` directly in markup and give list rows stable keys from
   the data.

6. **Use the built-in data and routing APIs.** Use `$fetch` for HTTP reads,
   `Group` for loading and error UI, and `$forms` for submissions that need
   pending state or validation errors. Use `route-to` for internal links and
   `navigate()` for navigation from code. Use `href` for external links,
   downloads, and same-page anchors.

7. **Choose the live API that matches the job.** Use live reads and matching
   `updates` keys to keep server query results current across browsers.
   Auwla manages SSE for those reads. Use `async *get` to stream progress
   from one request. Use a `websocket` server function for two-way messaging
   and `$track(room).status` for connection state. Use the live read’s
   `refresh` when the server needs to check for outside changes.

8. **Keep server functions thin.** Put app-facing calls in
   `server/functions/` and declare HTTP handlers with `async`. Use
   middleware for shared access checks, `server/helpers/` for reusable
   logic, and `server/services/` for shared resources. Explicitly export
   each `define.service` from its file. Use custom routes for URLs called
   by other systems.

9. **Verify the behavior through the app.** Type-check the project and
   exercise the flow you changed. For example, confirm a rejected invite
   stays out of the inbox, a disconnect updates the connection indicator,
   and a send acknowledgement preserves any new draft the user typed
   while waiting.
```

The sections below explain the rules with examples.

## State

### Use plain variables

```tsx
// Don't
const count = createState(0);
count.set(count.get() + 1);

// Do
let count = 0;
count++;
```

Any variable your code changes later is state. See [How it works](./how-it-works.md).

### Change objects and arrays in place

```tsx
// Don't
todos = [...todos, newTodo];
todos = todos.map(todo => todo.id === id ? { ...todo, done: true } : todo);

// Do
todos.push(newTodo);
todo.done = true;
```

Copying works too. Use it when you really want a new value, not to make the page
update. See [Changing objects and arrays](./state-and-derived.md#objects-arrays-map-and-set).

### Keep related fields in one object

```tsx
// Don't
let symbol = '';
let entry = '';
let stop = '';

function change(name: string, value: string) {
  if (name === 'symbol') symbol = value;
  else if (name === 'entry') entry = value;
  else if (name === 'stop') stop = value;
}

// Do
type TradeFields = {
  symbol: string;
  entry: string;
  stop: string;
};

const fields: TradeFields = { symbol: 'EURUSD', entry: '', stop: '' };

function change(name: keyof TradeFields, value: string) {
  fields[name] = value;
}
```

Changing `fields.entry` updates everything that reads it. Adding a field is one
line in the type, not a new variable and a new branch.

### Use a lookup table to map values

```tsx
// Don't
let label = '';
if (status === 'draft') label = 'Draft';
else if (status === 'ready') label = 'Ready to post';
else if (status === 'rejected') label = 'Rejected';
else label = 'Posted';

// Do
const statusLabels: Record<Status, string> = {
  draft: 'Draft',
  ready: 'Ready to post',
  rejected: 'Rejected',
  posted: 'Posted',
};

const label = statusLabels[status];
```

Keep `if`/`else` for real rules, where each branch checks something different:

```tsx
let postBlock = '';
if (!canEdit(staff, saved.author)) {
  postBlock = `Only ${saved.author.name} or an admin can post this.`;
} else if (unsaved) {
  postBlock = 'Save your changes first.';
}
```

Both stay up to date when what they read changes.

### Compute values, don't copy them with effects

```tsx
// Don't
let total = 0;
$effect(() => {
  total = price * quantity;
});

// Do
const total = price * quantity;
```

Use `$effect` only for things outside the page: the document title, storage, a
socket, a chart library. A timer that starts with the component, or an answer to a
click, needs none either. See
[You might not need an effect](./you-might-not-need-an-effect.md).

### Use `$snapshot` for "the value at the start"

```tsx
const original = $snapshot(title);
const changed = title !== original;
```

Don't keep a second variable and remember to update it by hand. See
[`$snapshot`](./state-and-derived.md#keeping-the-first-value-with-snapshot).

## Markup

### Quote text, write values bare

```tsx
// Don't
<p>Hello</p>        // reads a variable called Hello
<p>{count}</p>      // an object literal: { count: count }

// Do
<p>"Hello"</p>
<p>count</p>
```

See [Writing `.auwla` files](./auwla-files.md).

### Insert values with `{}` inside text

```tsx
// Don't
<p>"Posted as " + post.id + " on " + date + "."</p>

// Do
<p>"Posted as {post.id} on {date}."</p>
```

### Write attributes the simplest way

```tsx
// Don't
<select @change={chooseMarket}>
<button disabled={(count === 0)}>

// Do
<select @change=chooseMarket>
<button disabled=(count === 0)>
<form @submit={save.submit}>
```

In `.auwla`, write a single name bare and put expressions such as `save.submit`
in `(...)` or `{...}`. Use JSX braces for names in standard `.tsx`.
See [Attributes](./auwla-files.md#attributes).

### Give list rows a `key`

```tsx
for (const task of tasks) {
  <li key={task.id}>task.title</li>
}
```

Without a key, rows are matched by position, and their state stays in place when
the list is reordered. See [Lists](./conditionals-and-lists.md#lists).

### Use `if` and `for` in markup

```auwla
// Don't
<div>{loading ? <Spinner /> : error ? <Failed /> : <List items=items />}</div>

// Do
<div>
  if (loading) {
    <Spinner />
  } else if (error) {
    <Failed />
  } else {
    <List items=items />
  }
</div>
```

A short `? :` is fine for a value: `<p>count > 0 ? "In cart" : "Empty"</p>`.

## Files and components

### Put logic in `.ts` files

Validation, calculations, parsing and API helpers go in `.ts` modules. Components
build markup and handle events. Auwla follows state across all of them, so moving
code to a `.ts` file never breaks updates.

```
src/desk/draft/
├── AnalysisEditor.auwla
├── fields/
│   ├── PricePlan.auwla
│   └── TradeDetails.auwla
└── model/
    ├── signal-checks.ts
    └── signal-fields.ts
```

### Keep components small

When a component has more than about 200 lines of logic, split it. A form is a good
place to start: one component per group of fields, each receiving the values and a
`change` function. See [Sending changes back to the parent](./components.md#sending-changes-back-to-the-parent).

### Put the `<style>` block at the bottom

```tsx
import { Badge } from './Badge.auwla';

export function Card() {
  // ...
}

<style>
  .card {
    padding: 16px;
  }
</style>
```

The component is the first thing a reader sees. See [Styling](./styling.md).

### Share styles at the file level

Components that look alike can live in one file and share one `<style>` block.
Use `<style id>` and `@use` for styles shared across files. See
[Styles shared by a file's components](./styling.md#styles-shared-by-a-files-components).

## Data and forms

### Use the value, not a loading flag

```tsx
// Don't
let user = null;
let loading = true;
fetch('/api/me')
  .then(response => response.json())
  .then(data => {
    user = data;
    loading = false;
  });

// Do
const user = $fetch<User>('/api/me');
```

Use `<Group pending>` for what shows while it loads. See [Data](./data.md).

### Write form actions as `async` functions

```tsx
// Don't
const save = $forms(() => {
  const request = saveDraft(saved, title);
  $track(save).onSuccess(result => {
    saved = result;
  });
  return request;
});

// Do
const save = $forms(async (fields: FormData) => {
  saved = await saveDraft(saved, String(fields.get('title') ?? ''));
  return saved;
});
```

The code reads in the order it runs. `save.pending` and `save.errors` work the same.

### Let requests follow state

```tsx
// Don't
let user = null;
$effect(() => {
  fetchUser(id).then(data => {
    user = data;
  });
});

// Do
const user = $fetch<User>(`/api/users/${id}`);
```

The request is sent again when `id` changes.

### Don't let details hold up the page

```tsx
// Don't: the whole header waits for the unread count
<header suspend>
  <Logo />
  <Badge count={notices.filter(notice => !notice.read).length} />
</header>

// Do
const unread = $track(notices).status === 'success'
  ? notices.filter(notice => !notice.read).length
  : 0;
```

Wait for the content a page is about. Give details a fallback. See
[Data that shouldn't hold up the page](./data.md#data-that-shouldnt-hold-up-the-page).

## Routing

### Move with the router

Always use `route-to` for links to a route in your app. Auwla checks the path
and its parameters, renders a real link, and supplies `aria-current` for the
current route. Use `href` for external URLs and anchors within the current page.

```tsx
<a route-to="/dashboard">"Dashboard"</a>
<a href="https://example.com/docs">"External documentation"</a>
```

Use `navigate()` when code needs to change the route.

```tsx
// Don't
window.location.href = '/dashboard';

// Do
navigate('/dashboard');
```

`window.location` reloads the app and `history.pushState` hides the change from the
router. See [Navigating from code](./routing.md#navigating-from-code).

### Keep filters and search in the URL

Read them from `route.query` and write them with `navigate(…, { query, replace: true })`.
A reload or a shared link then shows the same page. See
[Keeping filters and search in the URL](./routing.md#keeping-filters-and-search-in-the-url).

## Server

### Declare HTTP server-function handlers with `async`

Use `async get`, `async post`, `async put`, `async patch` or `async delete`, even
when the handler returns a plain value. Use `async *get` when it yields a stream of
results. See [Server functions](./server-functions.md).

### Call your server through server functions

Prefer server functions for reads and writes initiated by your Auwla components.
Keep the handler, its arguments, and its result type together with
`define.function`. Auwla creates the endpoint and the typed import, so the
component can call a named function.

```ts
// server/functions/projects.ts
import { define } from '../define';

export const getProjects = define.function({
  async get({ services }) {
    return services.projects.list();
  },
});
```

Import `getProjects` from `#server-functions` and call `getProjects()` from a
component. The name leads back to the handler, and a change to the handler's
arguments or result flows through to the caller's types. See
[Server functions](./server-functions.md).

Use [custom routes](./server-integrations.md#your-own-routes) for requests that
need a URL you control, such as provider webhooks, sign-in callbacks, health
checks, or an API consumed by another app. Use a
[schema-backed form action](./server-functions.md#file-uploads) for file
uploads from your own form.

### Read the session once

```ts
// Don't: every function reads the cookie
export const getProfile = define.function({
  async get({ request, services }) {
    const session = await services.sessions.find(getCookie(request, 'session'));
    // ...
  },
});

// Do: middleware puts it in state, and a guard checks it
export const getProfile = member.function({
  async get({ state, services }) {
    return services.users.profile(state.session.userId);
  },
});
```

`member` is a [guard](./server-middleware.md#guards). See
[Signing users in](./server-auth.md#signing-users-in).

### Keep server functions thin

Keep `server/functions/` as the entry points for calls from your app. Group
related `define.function` exports in one file. Use a file's `middleware` export
or a folder's `_middleware.ts` to apply shared access checks.

- Put reusable helpers such as parsing, normalization, and calculations in
  `server/helpers/`.
- Put business operations in feature modules such as `server/desk/analyses.ts`.
- Put shared connections and SDK clients in `server/services/` and expose them
  with `define.service`.

The function takes the request inputs, calls the feature module, and returns
its result.

```ts
// server/functions/desk.ts
import { define } from '../define';
import { requireStaff } from '../auth/guards';
import { saveAnalysis, type AnalysisFields } from '../desk/analyses';

export const middleware = [requireStaff];

export const saveAnalysisDraft = define.function({
  async post({ state }, id: number, fields: AnalysisFields) {
    return saveAnalysis(id, fields, state.staff);
  },
});
```

See [Middleware](./server-middleware.md) and [Services](./server-services.md).

### Return `error()` for failures the user should see

```ts
// Don't
return { ok: false, message: 'Your session has ended.' };

// Do
return error({ message: 'Your session has ended.' }, { status: 401 });
```

With `{ ok: false }`, every caller has to check `ok` by hand, and a missed check
shows the wrong thing. `error()` makes the call fail, so `$forms`, `Group` and
`$track` handle it, and `error.message` is ready to show. See
[Errors](./server-functions.md#errors).

### Give `get` functions simple arguments

`get` arguments travel in the URL, so use strings, numbers, booleans or arrays of
them. If you need an object, the function is probably a `post`.

### Use `live` and `updates` instead of refetching

```ts
export const getNotes = define.function({
  async get({ services }) {
    return services.database.list();
  },

  live: () => ['notes'],
});

export const addNote = define.function({
  async post({ services }, text: string) {
    return services.database.add(text);
  },

  updates: () => ['notes'],
});
```

Every browser showing the notes updates when one is added. No refresh calls in your
components. See [Live data](./server-live.md).

### Don't poll from the browser

```tsx
// Don't
$effect(() => {
  const timer = setInterval(() => request.refresh(), 15_000);
  window.addEventListener('focus', () => request.refresh());
  return () => clearInterval(timer);
});

// Do: a live read, and the other service's webhook calls define.invalidate
export const getVerificationStatus = member.function({
  async get({ state, services }) {
    return services.verification.status(state.session.userId);
  },
  live: ({ state }) => ['verification', state.session.userId],
});
```

The page updates when the change happens, not up to 15 seconds later. If the other
service has no webhooks, add `refresh: '30s'` to the live read: the server checks it
while someone is reading, and the browser only hears about real changes. See
[Data another service changes](./server-integrations.md#data-another-service-changes).

### Make shared resources services

```ts
// Don't
export const db = connect(process.env.DATABASE_URL);

// Do
export const database = define.service('database', () => {
  return connect(process.env.DATABASE_URL);
});
```

A service is created the first time it's needed, and it's typed on
`context.services`. See [Services](./server-services.md).

## Types

### Declare shared types once

Put types used by both the server and the browser in one module, and import them
on both sides. Server function results are already typed from the server, so don't
redeclare them in components.

```ts
// src/desk/analysis.ts
export type AnalysisStatus = 'draft' | 'ready' | 'rejected' | 'posted';
```
