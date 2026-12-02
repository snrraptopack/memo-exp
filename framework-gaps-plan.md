# Framework gaps found while porting a Next.js app (2026-11-23)

Things syka-test had to hand-roll because the framework has no answer yet. Each one
will come up in any real app. For each: what an app writes today, what it would write
with the proposal, and what needs deciding. Not committed; a working plan.

---

## 1. Refuse cross-site changes by default

Session cookies go with every request, so a page on another site can make the user's
browser call `signOut()` or `sendTransfer()`.

**Today**, every app has to remember this:

```ts
// server/functions/_middleware.ts
import { error } from '@memoized-dom/server';
import { define } from '../define';

export const middleware = [
  define.middleware(({ request, url }, next) => {
    if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) {
      return error({ message: 'Open this form from the Syka workspace.' }, { status: 403 });
    }
    return next();
  }),
];
```

**Proposed**: nothing to write. A `post`/`put`/`patch`/`delete` server function called
from another site answers 403. An app that is called by another front end on purpose
names it:

```ts
const app = serve({
  define,
  trustedOrigins: ['https://admin.syka.com'],
});
```

**Decide:** server functions only (proposed), or your own `app.post` routes too? Webhooks
arrive from other sites, so routes should stay as the author writes them.

---

## 2. Keep each user's pages and data out of shared caches

**Today**, a global middleware, plus the same header on every error:

```ts
app.use(define.middleware(async ({ url }, next) => {
  const response = await next();
  const headers = new Headers(response.headers);
  if (/* HTML, server function, route data */) {
    headers.set('Cache-Control', 'private, no-store');
  }
  return new Response(response.body, { status: response.status, headers });
}));

export function failure(message: string, status: number) {
  return error({ message }, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
```

**Proposed**: nothing to write. Pages, server function results and `$routed` data are
sent `private, no-store`. A handler whose answer really is public says so:

```ts
export const getExchangeRates = define.function({
  cache: 'public, max-age=60',
  async get({ services }) {
    return services.rates.current();
  },
});
```

**Decide:** `no-store` (proposed, as Next.js does for dynamic pages) or `no-cache`; and
whether `cache` belongs on the function, or a returned `Response` with its own header is
enough.

---

## 3. Uploading files through a server function

**Today**, a raw route of about 50 lines, outside the typed and guarded path:

```ts
// server.ts
app.post('/api/account/avatar', uploadProfileAvatar);

// server/account/avatar.ts: its own origin check, session check, multipart
// parsing and size limit, read chunk by chunk
export async function uploadProfileAvatar(context: ServerContext) {
  if (context.request.headers.get('Origin') !== context.url.origin) return failure(…, 403);
  if (!context.services.syka.find(sessionId(context.request))) return failure(…, 401);
  // … read the body, stop past 5 MB, parse multipart, find the file …
}
```

```tsx
// the component calls a URL, untyped
const result = await $fetch<{ avatar_url: string }>('/api/account/avatar', { method: 'POST', body });
```

**Proposed**: a `File` parameter, with a size limit:

```ts
// server/functions/account/avatar.ts — guarded by the folder's middleware like the rest
export const uploadAvatar = define.function({
  maxSize: '5mb',
  async post({ state, services }, avatar: File) {
    if (!avatar.type.startsWith('image/')) {
      return error({ message: 'Choose a JPEG or PNG photo.' }, { status: 400 });
    }
    return services.users.setAvatar(state.session!.userId, avatar);
  },
});
```

```tsx
import { uploadAvatar } from '#server-functions';

export function AccountAvatar() {
  const upload = $forms(async (fields: FormData) => {
    return await uploadAvatar(fields.get('avatar') as File);
  });

  return (
    <form onSubmit={upload.submit}>
      <input name="avatar" type="file" accept="image/*" />
      <button type="submit" disabled={upload.pending}>"Upload"</button>
      for (const failure of upload.errors) {
        <p class="error">failure.message</p>
      }
    </form>
  );
}
```

The call is typed, middleware and `error()` work as everywhere else, and a file over
5 MB is refused before it is read in full.

**Decide:** `File` parameters mixed with ordinary ones (`post(ctx, avatar: File, caption:
string)`, proposed), or one `FormData` parameter; the default limit when `maxSize` is
not given.

---

## 4. Field errors from the server in `$forms`

**Today**, a `try`/`catch` inside the form, digging into the error's data:

```tsx
let firstError = '';
let lastError = '';

const form = $forms(async () => {
  try {
    await save({ first_name, last_name, email });
  } catch (error) {
    if (error instanceof RequestError && error.data && typeof error.data === 'object' &&
        'invalidFields' in error.data && Array.isArray(error.data.invalidFields)) {
      if (error.data.invalidFields.includes('first_name')) firstError = error.message;
      if (error.data.invalidFields.includes('last_name')) lastError = error.message;
    }
    throw error;
  }
});
```

An earlier draft here had the framework define an error shape (`error({ message, fields })`
and `form.fieldErrors`). Dropped: what a server function returns, errors included, is the
author's shape, not ours. The real gaps are smaller, and both start from what exists:

- A server function already takes an `input` schema (Standard Schema); the server checks it
  and answers 400 with the schema's issues.
- `$forms` already takes a `schema`; when it fails, `form.errors` holds one `kind: 'parse'`
  error per issue, each with the field's `path`.

**Gap A: the same schema's issues get lost when the server is the one that finds them.**
Use one schema on both sides:

```ts
// src/signup.ts, shared by the browser and the server
export const Signup = z.object({
  first_name: z.string().regex(/^\p{L}+$/u, 'Use letters only.'),
  email: z.string().email('Enter a valid email.'),
});

// server/functions/account.ts
export const signUp = define.function({
  input: Signup,
  async post({ services }, fields) { … },
});
```

```tsx
const form = $forms({ schema: Signup, action: fields => signUp(fields) });
```

If the browser's check catches it, `form.errors` has the issues with their paths. If the
server's check catches it (an older client, a rule only the server's schema version has),
`form.errors` gets one general error and the paths are gone. Fix: `$forms` reports the
server's input-validation issues exactly as it reports its own, `kind: 'parse'` with `path`.
No new shape: these are Standard Schema issues from the author's own schema, and the
framework already sends them.

**Gap B: an author's own error data arrives untyped.** For rules only the server knows
(the email is taken), the author returns any shape they like:

```ts
return error({ message: 'This email is already registered.', invalidFields: ['email'] },
  { status: 409 });
```

The framework adds nothing to it. But in the browser that data is `unknown`, which is why the
app above needs `instanceof` plus `'invalidFields' in error.data` plus `Array.isArray`.
Fix: keep the type. `error()` remembers its data's type, and the function offers a check
that narrows to the data its handler can return:

```tsx
for (const problem of form.errors) {
  if (problem.kind === 'submit' && signUp.isError(problem.cause)) {
    // problem.cause.data: { message: string; invalidFields: string[] }
  }
}
```

**Decide:** A as described? For B, the check's name (`signUp.isError`) or a type-only helper
instead (`ErrorData<typeof signUp>`).

---

## 5. Data that changes somewhere else

A status that an outside service changes (identity verification finishing) has to show
up without a reload.

**Today**, polling and a focus listener in an effect:

```tsx
export function VerificationRefresh({ watch, refresh }) {
  $effect(() => {
    let checking = false;
    function check() {
      if (checking || document.visibilityState !== 'visible') return;
      checking = true;
      void refresh().then(() => { checking = false; }, () => { checking = false; });
    }
    const timer = watch ? setInterval(check, 15_000) : undefined;
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  });
  return <></>;
}
```

**Not a gap: this works today**, and is now documented in docs-next (server.md, "Data
another service changes"; best-practices, "Don't poll from the browser"). The provider's
webhook tells the server, the read is live, no polling:

```ts
// server/functions/verification/status.ts
export const getVerificationStatus = define.function({
  async get({ state, services }) {
    return services.verification.status(state.session!.userId);
  },
  live: ({ state }) => ['verification', state.session!.userId],
});

// server.ts
app.post('/webhooks/identity', async (context) => {
  const event = await context.services.verification.readWebhook(context.request);
  define.invalidate(['verification', event.userId]);
  return { received: true };
});
```

**But it is a gap when the other system doesn't tell us** (corrected 2026-11-23, raised by
the user). A live key updates only when our own server says so (`updates` or
`define.invalidate`). Three cases:

| The other system | Today | Gap |
| --- | --- | --- |
| Sends webhooks | a route calls `define.invalidate` | none |
| Has a change feed (SSE, WebSocket, Postgres `LISTEN`, Redis pub/sub) | subscribe once at startup: `feed.onChange(() => define.invalidate(['orders']))` | none worth an API (it stays connected with no readers: one idle connection) |
| Has nothing | someone polls | nothing in the framework: authors poll from the browser (every tab) or write their own timer |

An async generator `get` works but is per connection: 100 open tabs run 100 loops against
the other API, and it can't combine with `live`/`updates` (the compiler rejects live +
generator).

What's missing is "while anyone reads this key, keep it fresh from outside". The live hub
already knows when a key gets its first reader and loses its last (`live.ts`, `subscribe`),
but doesn't expose it.

**Proposed**, declared on the function, never at the call site:

```ts
// Rerun on the server while someone reads it; readers get a value only when it changed.
export const getVerificationStatus = define.function({
  async get({ state, services }) {
    return services.verification.status(state.session!.userId);
  },
  live: ({ state }) => ['verification', state.session!.userId],
  refresh: '30s',
});
```

A `define.watch(key, start)` for feeds (start with the first reader, stop after the last)
was considered and dropped: it only saves one idle connection, and the user found it unclear.
Subscribing once at startup and calling `define.invalidate` already works.

**Check before building:** whether an invalidation reruns `get` once per key or once per
subscription. Several readers of one key should cost one call to the other API. With several
server processes, each one polls for its own readers: bounded by processes, not tabs.

**Built 2026-11-23** (commit 90be052a), documented in docs-next server.md, "When the other
service can't tell you". Each open reader runs its own checks, since a read can depend on who
is reading (its session, its state); sharing one check per key would need a guarantee that the
key alone decides the result. Not built: an extra check when a tab comes back into focus.

---

## 6. Two-way input binding (`.auwla`)

**Today**, one handler per input:

```tsx
let identifier = '';
let password = '';

function changeIdentifier(event: Event) {
  identifier = (event.currentTarget as HTMLInputElement).value;
}
function changePassword(event: Event) {
  password = (event.currentTarget as HTMLInputElement).value;
}

<input value=identifier onInput=changeIdentifier />
<input type="password" value=password onInput=changePassword />
```

**Proposed** (the planned P6-BIND slice; the spelling is the slice's to settle):

```tsx
let identifier = '';
let password = '';

<input bind:value=identifier />
<input type="password" bind:value=password />
<input type="checkbox" bind:checked=remember />
<select bind:value=country>…</select>
```

It also works on a field of an object: `<input bind:value=draft.first_name />`.

---

## 7. Debounce (`.auwla`)

**Today**:

```tsx
let searchTimer: ReturnType<typeof setTimeout> | undefined;
$effect(() => () => clearTimeout(searchTimer));

function changeSearch(event: InputEvent) {
  const value = (event.currentTarget as HTMLInputElement).value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => updateQuery(1, value), 300);
}

<input type="search" onInput=changeSearch />
```

**Proposed** (the planned `@` events with modifiers, DX-53):

```tsx
function search(event: InputEvent) {
  updateQuery(1, (event.currentTarget as HTMLInputElement).value);
}

<input type="search" @input.debounce(300)=search />
```

The timer is cleared when the component leaves. With binding (6), the same thing for
state: `<input bind:value.debounce(300)=search />`.

---

## 8. Declarations in a loop or `if` (`.auwla`)

**Today** this is rejected ("outside the initial JSX+ core profile"):

```tsx
for (const section of sections) {
  const current = path === section.path || path.startsWith(section.path + '/');
  const notification = section.path === '/notifications' && unread > 0;
  <a route-to={section.path} aria-current={current ? 'page' : undefined}>
    section.label
    if (notification) {
      <span class="badge">badge</span>
    }
  </a>
}
```

and has to become either a computed list before the loop, or a component per row.

**Proposed**: allow it. Each `const` belongs to its row and updates like a component's
computed values (when `path` or `unread` changes, `current` and `notification` follow).
Only `const`; `let` in a loop body stays an error, since a row has no place to keep
changed state.

**Now:** a clearer message, until it is allowed:

```
Declarations aren't allowed inside a `for` body yet.
Compute `current` before the loop, or move the row into its own component.
```

---

## 9. Window and document events

**Today**, every layout and menu:

```tsx
$effect(() => {
  function onKeyDown(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key === 'b') {
      event.preventDefault();
      toggleSidebar();
    }
  }
  function closeOutside(event: PointerEvent) {
    if (!menu?.contains(event.target as Node)) open = false;
  }
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('pointerdown', closeOutside);
  return () => {
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('pointerdown', closeOutside);
  };
});
```

**A possible future option, NOT how to write it today** (today this code is broken; see
the test below, and use `$effect` with a cleanup instead). No new syntax: listen to
`window` and `document` the plain way, in the component, and the compiler makes the
component own the listener: it is removed when the component leaves, and the line is
skipped when the page renders on the server, where there is no `window`:

```tsx
export function Workspace() {
  let collapsed = false;

  function onKeyDown(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key === 'b') {
      event.preventDefault();
      collapsed = !collapsed;
    }
  }

  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('pointerdown', closeOutside);
  window.matchMedia('(min-width: 768px)').addEventListener('change', closeNavigation);

  return <div class="workspace" data-collapsed=collapsed>…</div>;
}
```

No `$effect`, no cleanup function, no matching `removeEventListener`. The same goes for
anything else the component listens to that lives longer than it.

**Tested today (2026-11-23, dev server + Edge)** with exactly those three lines in a
component body, the component shown and hidden by a button:

- Server render: `ReferenceError: window is not defined`. The server still answers 200
  but with an empty `<div id="root"></div>`, so the page loses server rendering quietly.
- Browser, shown: works (2 key presses, 2 calls, the count on the page updates).
- Browser, after the component left: the listener still fires on every key press.
- Browser, shown again: every key press calls the handler twice (old listener + new).

So the plain lines are unsafe in both places today, which is why apps wrap every
listener in `$effect` with a cleanup. The compiler also wraps those lines in its state
tracking (the handler changes `presses`), which owning them would have to keep correct.

**The same listeners inside `$effect` with a cleanup, tested the same way:** the server
renders the page, the listener works while shown, is gone after the component leaves,
and runs once when shown again. `$effect` never runs on the server, so it already is
the browser-only gate, with cleanup. No `isServer` flag is needed: a `typeof window`
check in the body would still leave the listener behind, and if it changed what renders,
the server's HTML and the browser's would differ. Now documented in docs-next
(effects.md, "Effects run only in the browser"; its storage example read `localStorage`
in the body and was fixed, tested with server rendering).

**What is still missing is being told.** The server already catches the failure and
prints it in the terminal (`[memoized-dom] server render of / failed: ReferenceError:
window is not defined`), but the browser shows nothing: the page arrives empty, the
browser builds it itself, and everything looks fine. The Vite plugin doesn't pass server
render errors on to the browser.

A build error was considered and dropped: no list of browser-only APIs is ever complete,
and a client-only app may read `localStorage` in a component body. Only the server render
knows whether a component actually ran there and failed. Proposed, in order:

1. **Show a failed server render in the browser, in dev**, as Vite's error overlay with
   the source-mapped stack:

   ```
   Server render of / failed
   ReferenceError: window is not defined
       at Workspace (src/layout/Workspace.auwla:58:3)

   The browser built this page itself, so it works, but it arrived empty.
   Code that needs the browser belongs in $effect(() => { … }).
   ```

   - No list: it catches any API, a library that touches `document` when imported, or a
     missing environment variable.
   - Client-only apps never render on the server, so it never fires for them. In a
     full-stack app it fires only for components that really rendered on the server.
   - Dev only. Production keeps today's behaviour: the page works, and the failure is
     logged on the server or sent to `onRender`.
   - Where: the compiler's dev-server layer decides; the Vite plugin (and the Bun dev
     server, if it has an overlay) only passes it on. Test: a browser test where a
     component reads `window` in its body gets the overlay and the page still works.

2. **Optionally, later:** the automatic ownership above, so the plain line is simply
   right. Decide after 1, since 1 alone already ends the silent failure.

**Decide:**

- After the overlay: should the compiler also own these calls automatically, or
  should they stay an explicit `$effect` (today's documented way)?
- Which targets count: `window`, `document`, a `matchMedia` result (proposed), or any
  object with `addEventListener` that the component didn't create.
- A listener added inside a handler or a callback, rather than in the component body,
  stays the author's to remove.

---

## 10. Seeing why a live read failed

Raised by the syka-test agent (2026-11-23): it proved the framework hid the tracking error,
but couldn't find why that live read failed in the user's session. A developer should see
that from the failing read itself.

**Today**, a live read that throws on the server:

```tsx
const tracking = getTracking(reference);

$track(tracking).error?.message; // 'Live query failed'
// which function? why? which server log line?
```

```
# the server terminal, among every other request
[memoized-dom] Stream failed: GET /_fn/transactions/getTracking TypeError: fetch failed
    at track (server/services/syka.ts:84:13)
```

The browser gets no function name, no cause and nothing to match against the log. The
terminal has the cause, but with several tabs and reads open nothing ties that line to the
read that broke on screen. Dev diagnostics exist, but they only reach the devtools package
when it's installed.

**Proposed: in dev, the browser sees the cause** in the console, with no code from the author:

```
Live read getTracking failed on the server: fetch failed
    at track (server/services/syka.ts:84:13)
```

And on the read, for an error screen that wants it in dev:

```tsx
$track(tracking).error?.message; // 'fetch failed' in dev
```

**In production, a reference instead of the cause.** Thrown errors stay private, as now, but
the browser and the server log share a short id:

```tsx
$track(tracking).error?.message;   // 'Live query failed'
$track(tracking).error?.reference; // 'f3k9q2'
```

```
[memoized-dom] Stream failed (f3k9q2): GET /_fn/transactions/getTracking TypeError: fetch failed
```

A user's report or a support screen showing the reference leads straight to the log line.

- An `error()` the function returns stays as it is: its status, message and data are public,
  in dev and in production (built 2026-11-23, commit 1f70c9d5).
- Same treatment for a streaming (generator) function, which today sends only
  `Streaming function failed`.
- Pairs with 9's dev overlay: a failed server render and a failed live read both show their
  cause in the browser in dev.

**Decide:** the property name (`reference`), and whether production should show the
function's name in the browser (proposed: no, the name stays in the server log).

---

## 11. A live read that recovers after a failure

**Today**, a live read that fails once stops for good. The error stays until the page
reloads or the component mounts again, even after the outside service is back and the key
has been invalidated. Apps write the recovery themselves:

```tsx
const tracking = getTracking(reference);

$effect(() => {
  if ($track(tracking).error === null) return;
  const timer = setTimeout(() => $track(tracking).refresh(), 5000);
  return () => clearTimeout(timer);
});
```

**Proposed**: a failed read retries by itself, while someone reads it. The component writes
nothing:

```tsx
const tracking = getTracking(reference);
```

```tsx
// The last value stays on screen; the error is there to show if you want to.
<Group pending=Loading>
  if ($track(tracking).error) {
    <p class="notice">"Tracking is out of date. Retrying…"</p>
  }
  <Timeline events={tracking.events} />
</Group>
```

- The last value stays on screen; `$track(read).error` is set while it's failing.
- Retries back off: 1s, 2s, 4s… up to 30s, as the shared connection already reconnects.
- The first success clears the error. An invalidation (`updates`, `define.invalidate`) or a
  `refresh` check also tries at once.
- Stops when nobody is reading.
- **Not retried:** an `error()` the function returned on purpose. A 404 or a 403 is an answer,
  not a failure; asking again gives the same answer. It stays until the read's key or
  arguments change or it's invalidated.

**Decide:** whether a returned 5xx `error()` (like `503 Tracking temporarily unavailable`)
retries too (proposed: yes, 5xx means "try later"; 4xx doesn't retry), and whether there's
a cap after which it stops and stays failed (proposed: no cap while someone is reading).

---

## Suggested order

1. **1 and 2**: security defaults, small, server only, no new syntax.
2. **3**: uploads, the largest, touches the compiler, server and data packages.
3. **4**: field errors, small, data and server.
4. **9's dev overlay**: small, the dev-server layer plus the plugins passing it on, and it
   turns a server render that quietly fails into a message you can't miss.
5. **10**: seeing why a live read failed. Small, server and data, no API decision beyond a
   name; can go first, since it makes every later live bug faster to find.
6. **11**: recovery after a failure, once its decisions are made. It changes what every app
   sees after a temporary failure.
7. **6 to 8**: JSX+ slices with their spec and fixtures (8's clearer message can go first).

(5 was a documentation gap, now fixed in docs-next.)
