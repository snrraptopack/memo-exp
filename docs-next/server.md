# Server

An Auwla app can have its own server. It renders pages before they reach the
browser, and it runs **server functions**: functions you write on the server and
call from your components as if they were local.

Server functions use the same loading and form behavior covered in [Data](./data.md).
This guide shows where to write the functions and how to connect them to your app.

```bash
npm install @auwla/server
```

## Project layout

```
my-app/
├── index.html
├── vite.config.ts
├── tsconfig.json
├── server.ts             the server's entry
├── server/               code that only runs on the server
│   ├── define.ts
│   ├── services/         shared resources, like a database
│   │   └── database.ts
│   └── functions/        server functions, one file per group
│       └── notes.ts
└── src/
    ├── main.ts
    └── App.auwla
```

Tell the Vite plugin about the server entry and the server folder:

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  appType: 'custom',
  plugins: [
    auwla({
      clientEntry: 'src/main.ts',
      serverEntry: 'server.ts',
      server: 'server',
      runtime: 'bun',
    }),
  ],
});
```

`runtime` is where the built server runs: `'bun'`, `'node'` or `'cloudflare'`. See
[Deploying](./deploying.md).

Nothing in the `server` folder is ever sent to the browser. If browser code imports
from it by mistake, the build stops and tells you.

Add `<!--ssr-outlet-->` inside your root element, so the server knows where to put
the rendered page:

```html
<div id="root"><!--ssr-outlet--></div>
```

In `tsconfig.json`, add two paths so TypeScript can find server code and the
generated server function types:

```json
{
  "compilerOptions": {
    "paths": {
      "#server-functions": ["./.auwla/server-functions.d.ts"],
      "#server/*": ["./server/*"]
    }
  },
  "include": ["src", "server", "server.ts", ".auwla/**/*.d.ts"]
}
```

## The server entry

```ts
// server/define.ts
import { createDefine } from '@auwla/server';

type RequestState = {
  userName: string;
};

export const define = createDefine<RequestState>();
```

```ts
// server.ts
import { serve } from '@auwla/server';
import { define } from '#server/define';
import { App } from './src/App.auwla';

const app = serve({
  define,
  state: () => ({ userName: 'Guest' }),
});

app.ssr(App);

export default app;
```

- `createDefine<RequestState>()` sets the type of the per-request `state` object.
  You use the returned `define` to declare server functions, middleware and
  services.
- `serve` creates the app. `state` builds a fresh state object for each request.
- `app.ssr(App)` renders `App` for every page request.
- `#server/define` is how you import from the `server` folder.

## Server functions

Each file in `server/functions` exports functions made with `define.function`. The
key you use, `get`, `post`, `put`, `patch` or `delete`, is the HTTP method:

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
- Other methods return a promise. `await` it, or hand it to `$forms`.

The types flow through: `notes` has the type `getNotes` returns on the server, and
TypeScript checks the arguments you pass.

### Arguments

The first parameter is always the request context. Your own parameters come after
it, and are what you pass from the browser.

- `get` arguments travel in the URL, so each needs a simple type: `string`,
  `number`, `boolean`, or an array of one of those.
- Arguments of other methods travel as JSON in the request body, so any
  JSON-friendly value works.

A file in `server/functions` can only export server functions, plus an optional
`middleware` export. Anything else would be visible to the browser, so the build
rejects it.

### What the browser receives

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

### The context

| Property | Contents |
| --- | --- |
| `request` | The `Request` |
| `url` | The request URL |
| `state` | The per-request state from `serve({ state })` and your middleware |
| `services` | Your services (below) |
| `platform` | Runtime extras, like a Cloudflare Worker's `env` |
| `requestId` | The request's id, to put in your logs ([Tracing](#tracing)) |

### Errors

Return `error(body, { status })` to answer with an error status. If the body has a
`message`, the browser shows it as the error's message. In the example above,
`form.errors` shows "A note needs some text."

A thrown error answers `500 Internal Server Error`, and its message isn't sent to
the browser.

Use `error()` rather than `json()` for failures. `json(body, { status: 400 })` fails
too, but TypeScript counts its body as a result, so every caller has to check for
it. `error()` keeps it out of the function's type.

### Work after the response

Some work shouldn't make the browser wait: a receipt to email, an event to log, a
cache to warm. Give it to `after()`, and it runs once your function has answered:

```ts
import { after } from '@auwla/server';

export const placeOrder = define.function({
  input: z.object({ item: z.string() }),
  async post({ services }, { item }) {
    const order = await services.orders.place(item);
    after(() => services.mail.sendReceipt(order));
    return order;
  },
});
```

It works the same on Cloudflare Workers, Bun and Node, with nothing to set up, and the
work is never cut short: a Worker stays alive until it ends (through the Worker's
`waitUntil`), and a Bun or Node server finishes it before it stops for a deploy (up to
`shutdownTimeout`). A failure is logged, since the browser already has its answer. The
answer's headers and cookies are sent by then, so the work can't change them. It works
in middleware and your own routes too; in a [job](#jobs-on-a-schedule) it starts at once.

## Live data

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

To update live readers from somewhere else, such as a webhook or a background job,
call `define.invalidate`:

```ts
app.post('/api/import', (context) => {
  context.services.database.add('Imported note', 'System');
  define.invalidate(['notes']);
  return { ok: true };
});
```

**When reading fails.** If the live `get` throws, or the server is restarting and
answers 502, the page keeps the last value and `$track(notes).error` says what
went wrong. The browser asks again after 1 second, then 2, up to 30, until it
works, and then the error clears. An `error()` with a 4xx status, such as 401 or
404, is an answer, so the browser doesn't ask again.

What the function threw stays on the server. The browser gets `error.reference`, a
short id that is also in the server's log line, so a user's report leads to it. In
development, the browser console also shows what went wrong. With your own
`onError`, log `errorReference(error)` from `@auwla/server` to keep the link.

### Data another service changes

Sometimes the change doesn't come from your app at all: a payment provider confirms
a payment, or an identity check finishes. Don't make the browser ask again every few
seconds. Make the read live, and let the other service tell your server:

```ts
// server/functions/verification.ts
export const getVerificationStatus = define.function({
  async get({ state, services }) {
    return services.verification.status(state.session!.userId);
  },

  live: ({ state }) => ['verification', state.session!.userId],
});
```

```ts
// server.ts: the address you give the provider for its webhooks
app.post('/webhooks/identity', async (context) => {
  const event = await context.services.verification.readWebhook(context.request);
  define.invalidate(['verification', event.userId]);
  return { received: true };
});
```

```tsx
export function VerificationPage() {
  const status = getVerificationStatus();

  return <p>"Status: {status.state}"</p>;
}
```

When the webhook arrives, the page shows the new status, in every tab the user has
open. The component has no timer and no refresh call.

If the service can push changes to your server instead, such as a database's change
notifications or a provider's event stream, subscribe to it once when the server
starts, and call `define.invalidate` from there:

```ts
// server.ts
orders.onChange(() => define.invalidate(['orders']));
```

#### When the other service can't tell you

Some services have no webhooks and no events. The only way to know is to ask them
again. Add `refresh` to the live read, and your server asks for you:

```ts
export const getShipment = define.function({
  async get({ services }, trackingNumber: string) {
    return services.carrier.track(trackingNumber);
  },

  live: (_context, trackingNumber) => ['shipment', trackingNumber],
  refresh: '30s',
});
```

The component stays the same: `getShipment(trackingNumber)`. While someone has it on
screen, the server runs `get` again every 30 seconds. The browser gets the result
only when it changed, so nothing on the page redraws for an unchanged answer. When
nobody is reading it anymore, the checks stop.

- Write the interval in seconds or minutes: `'30s'`, `'5m'`. The shortest is `'1s'`.
- If a check fails, the page keeps showing the last value, and the next check tries
  again. One bad answer from the other service doesn't end the read.
- `updates` and `define.invalidate` still update it at once. `refresh` only covers
  the changes nobody tells you about.

#### Many people watching the same thing

A hundred people following one shipment don't cost a hundred checks every 30 seconds.
`getShipment` above reads only `services` and its tracking number, so its answer is the
same for everyone, and your server makes one check for all of them.

A read that looks at the person is different, and the server notices. If `get` uses
`state` or `request`, people whose `state` or headers differ never receive each other's
result. Each gets their own checks, and one person's open tabs still share theirs:

```ts
export const getMyOrders = define.function({
  async get({ services, state }) {
    return services.orders.of(state.user.id);
  },

  live: ({ state }) => ['orders', state.user.id],
  refresh: '30s',
});
```

You don't configure this, and the `live` key doesn't change it. Two things follow:

- Put permission checks in middleware. It runs for each person before they join, so a
  function can stay shared and still be private.
- Take request data from the function's first argument, not from your own
  `AsyncLocalStorage`. A check made for many people runs outside all their requests, so
  there's nothing in it.

#### Checking faster or slower depending on the answer

A payment that's still pending is worth checking often. One that succeeded will never
change, so checking it is wasted work. Give `refresh` a function instead. It receives
the last result `get` returned, and chooses when to check next:

```ts
export const getPaymentStatus = define.function({
  async get({ services }, reference: string) {
    return services.payments.status(reference);
  },

  live: (_context, reference) => ['payment', reference],

  refresh: (payment) => {
    if (payment.state === 'pending') return '5s';
    // A failed or cancelled payment can still go through late.
    if (payment.state === 'failed' || payment.state === 'cancelled') return '1m';
    return false;
  },
});
```

`payment` is typed from what `get` returns. Returning `false` stops the checks. The read
stays live, so a webhook or an `updates` key can still change it, and the function then
runs again on that new result: a payment that goes back to pending starts being checked
again.

- It runs after every result: the first one, each check, and each change your app
  announces. A check that fails doesn't call it; the last pace stays.
- Keep it to a decision about the data. Equivalent reads in the same server
  process share their scheduled check and use its result to choose the next pace.
- Write it after `get`, like `live`. Its parameter takes its type from what `get` returns.

Prefer a webhook or an event stream when the service has one. The page then updates
as soon as the change happens, not up to 30 seconds later.

#### When a check finds a change other pages show

A check can find something that other live data depends on. A transfer that settles
also adds an item to the user's inbox. The code that saves the new status knows, so
it says so with `define.invalidate`:

```ts
export const getTransfer = define.function({
  async get({ services }, id: string) {
    const transfer = await services.bank.transfer(id);

    // True only when the status is new, after saving it and adding the inbox item.
    const changed = await services.transfers.saveStatus(transfer);
    if (changed) {
      define.invalidate(['inbox', transfer.userId]);
    }

    return transfer;
  },

  live: (_context, id) => ['transfer', id],
  refresh: '15s',
});
```

The people watching the same transfer share one check, so the inbox updates once.
Only call `define.invalidate` for a change you saved. Called on every check, it would
reload the inbox every 15 seconds.

### Jobs on a schedule

`define.invalidate` reaches the live readers of the server process that calls it, and,
with a [bus](./deploying.md#several-server-processes), those of your app's other server
processes. A process that isn't one of them can't reach the readers, so where a job runs
decides how it tells them.

**In the web server's process.** Start it in `server.ts`. It can call
`define.invalidate` itself:

```ts
// server.ts
import { define } from './server/define';
import { expireUnpaidOrders } from './server/orders';

const app = serve({ define });

setInterval(async () => {
  const expired = await expireUnpaidOrders();
  if (expired > 0) {
    define.invalidate(['orders']);
  }
}, 60_000);
```

A job runs outside any request, so it has no `context` and no `services`. Give it the
database another way, such as a module both the job and your service import.

This works on Bun and Node, where the server keeps running. A host that starts your
code per request, like Cloudflare Workers, doesn't keep timers between requests.

**In another process**, such as a cron job, a queue worker or a second container, even
on the same machine: it can't reach the readers. Let it do its work, then call a route
in your app that says what changed:

```ts
// server.ts
app.post('/jobs/orders-changed', async ({ request }) => {
  if (request.headers.get('authorization') !== `Bearer ${process.env.JOBS_SECRET}`) {
    return new Response(null, { status: 401 });
  }
  define.invalidate(['orders']);
  return { ok: true };
});
```

```ts
// jobs/expire-orders.ts, run by cron
await expireUnpaidOrders();
await fetch('https://example.com/jobs/orders-changed', {
  method: 'POST',
  headers: { authorization: `Bearer ${process.env.JOBS_SECRET}` },
});
```

Check a secret on that route. Your own routes are open to anyone who knows the address.

With several web server processes, each has its own readers and the route reaches one of
them; give `serve` a [bus](./deploying.md#several-server-processes) and that one tells
the rest. On Cloudflare Workers it does with nothing to set.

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

## Components rendered on the server

A server function can return markup with `page(...)`. The component runs on the
server, and its HTML is shown wherever you place the result. Server functions that
use `page` can be written in `.auwla` or `.tsx`:

```tsx
// server/components/Receipt.auwla
type ReceiptProps = {
  orderId: string;
  total: number;
};

export function Receipt({ orderId, total }: ReceiptProps) {
  return (
    <section class="receipt">
      <h2>"Order {orderId}"</h2>
      <p>"Total: GH₵ {total.toFixed(2)}"</p>
    </section>
  );
}
```

```tsx
// server/functions/orders.auwla
import { page } from '@auwla/server';
import { define } from '../define';
import { Receipt } from '../components/Receipt.auwla';

export const getReceipt = define.function({
  async get({ services }, orderId: string) {
    const order = await services.database.order(orderId);

    return page(<Receipt orderId={orderId} total={order.total} />);
  },
});
```

```tsx
import { getReceipt } from '#server-functions';

export function OrderView() {
  const receipt = getReceipt('A17');

  return <div>receipt</div>;
}
```

A component with no interactivity is sent as HTML only, with none of its code.
Libraries it calls while rendering, like a Markdown renderer or a syntax
highlighter, stay on the server with it.

A component with event handlers or state goes to the browser too, with everything
it imports. It can't take other code of the `server` folder with it: if it imports
your database module, the build stops and names the import. Use such code in the
server function, and pass the page the result, as in
`page(<Post html={markdown(post.body)} />)`. A package it imports goes to the
browser with it, and the build warns you, in case you meant it to stay on the
server.

Only the fields the page reads cross the network. Pass it a whole `user`, and if
it reads only `user.name`, the user's other fields stay on the server.

Add `live` to the function, and the page re-renders on the server when its data
changes. What the user typed or opened in it stays as it was.

## Services

A service is something your server functions share, like a database connection.
Put each one in `server/services/`:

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

## Middleware

Middleware runs before your handlers. It receives the context and `next`, and
returns a response:

```ts
import { serve, getCookie } from '@auwla/server';
import { define } from '#server/define';

const readUser = define.middleware((context, next) => {
  context.state.userName = getCookie(context.request, 'name') ?? 'Guest';
  return next();
});

const requireAdmin = define.middleware((context, next) => {
  if (context.state.userName !== 'admin') {
    return new Response('Admins only', { status: 403 });
  }
  return next();
});

app.use(readUser);
app.use('/api/admin/*', requireAdmin);
```

- `app.use(middleware)` runs it for every request.
- `app.use(path, middleware)` runs it for matching paths only.
- Export `middleware` from a server functions file to run it for every function in
  that file:

```ts
export const middleware = [requireAdmin];
```

Because it covers the whole file, functions that need different checks go in
different files. Signing in can't require a signed-in user, for example, so it
doesn't share a file with functions that do.

- A `_middleware.ts` file in a folder under `server/functions` does the same for
  every function in that folder.

## Cookies

```ts
import { json, setCookie, deleteCookie, getCookie } from '@auwla/server';

export const signIn = define.function({
  async post(_context, name: string) {
    const response = json({ name });
    setCookie(response, 'name', name, { maxAge: 60 * 60 * 24 });
    return response;
  },
});

export const signOut = define.function({
  async post() {
    const response = json({ signedOut: true });
    deleteCookie(response, 'name');
    return response;
  },
});
```

`getCookie(request, name)` reads one. To set a cookie, build the response with
`json(...)` and add the cookie to it. The browser still receives `{ name }` as the
function's result.

A cookie is safe by default. Scripts on the page can't read it (`httpOnly`), it
only travels over HTTPS (`secure`), and other websites' requests don't carry it
(`sameSite: 'lax'`). The development server leaves out `secure` on plain HTTP, so
signing in works there too. A cookie a script must read, like a theme, says so:
`{ httpOnly: false }`.

`setCookie` also takes `path` (`/` unless you say otherwise), `domain`, `maxAge` in
seconds and `expires`. Delete a cookie with the same `path` and `domain` you set it
with.

## Signing users in

Read the session in one place, at the start of each request, and keep it in
`state`. Pages, `$routed` functions and server functions then read
`state.session`, and nothing reads the cookie a second time.

```ts
// server/define.ts
import { createDefine } from '@auwla/server';

export type Session = {
  id: string;
  userId: string;
  name: string;
};

type RequestState = {
  session?: Session;
};

export const define = createDefine<RequestState>();
```

```ts
// server/session.ts
import { getCookie } from '@auwla/server';
import { define } from './define';

export const readSession = define.middleware(async (context, next) => {
  const id = getCookie(context.request, 'session');
  if (id !== undefined) {
    context.state.session = await context.services.sessions.find(id);
  }
  return next();
});
```

```ts
// server.ts
const app = serve({ define, state: () => ({}) });
app.use(readSession);
app.ssr(App);
```

`app.use` runs for every request, so pages, `$routed` functions and server
functions all see `state.session`.

**Pages.** Check the session in the `$routed` of the layout that holds the
signed-in pages. Every page under it is covered:

```tsx
import { redirectRoute } from '@auwla/router';

export function Workspace() {
  const account = $routed(({ state }) => {
    if (state.session === undefined) {
      return redirectRoute('/login');
    }
    return { name: state.session.name };
  });

  return <main>"Signed in as {account.name}"</main>;
}
```

Return only what the page shows. The result is sent to the browser.

**Server functions.** Put the functions that need a session in their own folder,
with a `_middleware.ts` that turns everyone else away:

```ts
// server/functions/account/_middleware.ts
import { error } from '@auwla/server';
import { define } from '../../define';

export const middleware = [
  define.middleware((context, next) => {
    if (context.state.session === undefined) {
      return error({ message: 'Sign in to continue.' }, { status: 401 });
    }
    return next();
  }),
];
```

Signing in and signing up go in another folder, such as `server/functions/auth`.

**Signing in and out.** The sign-in function sets the cookie, and the form loads
the next page:

```ts
// server/functions/auth/session.ts
import { deleteCookie, error, getCookie, json, setCookie } from '@auwla/server';
import { define } from '../../define';

export const signIn = define.function({
  async post({ services }, email: string, password: string) {
    const session = await services.sessions.signIn(email, password);
    if (session === null) {
      return error({ message: 'Email or password is incorrect.' }, { status: 401 });
    }

    const response = json({ name: session.name });
    setCookie(response, 'session', session.id, { maxAge: 60 * 60 * 24 * 7 });
    return response;
  },
});

export const signOut = define.function({
  async post({ request, services }) {
    const id = getCookie(request, 'session');
    if (id !== undefined) {
      await services.sessions.remove(id);
    }

    const response = json({ signedOut: true });
    deleteCookie(response, 'session');
    return response;
  },
});
```

```tsx
import { reloadData } from '@auwla/data';
import { navigate } from '@auwla/router';
import { signIn } from '#server-functions';

export function LoginPage() {
  const form = $forms(async (fields: FormData) => {
    await signIn(String(fields.get('email') ?? ''), String(fields.get('password') ?? ''));
    reloadData();
    navigate('/dashboard', { replace: true });
  });

  return (
    <form onSubmit={form.submit}>
      <input name="email" type="email" />
      <input name="password" type="password" />
      <button type="submit" disabled={form.pending}>"Sign in"</button>
      for (const failure of form.errors) {
        <p class="error">failure.message</p>
      }
    </form>
  );
}
```

A wrong password shows "Email or password is incorrect." from `form.errors`.

After signing in or out, call `reloadData()`. Data already on the page belongs to
the person who was signed in before: it reloads every read on screen, live ones
included, forgets cached data, and prepares the page's `$routed` data again (see
[`reloadData`](./reference/data.md#reloaddata)). Call it before `navigate`, so the
next page loads as the new person too.

**Live data per user.** Put the user in the key, so one person's change doesn't
reload everyone's data:

```ts
live: ({ state }) => ['notifications', state.session!.userId],
```

A key only decides who reloads. The function still has to load only what the user
may see.

**Other websites.** A browser sends the user's cookies even when another website's
page makes the request. So a `post`, `put`, `patch` or `delete` server function
answers 403 to a page that isn't yours, before any middleware runs. Forms, live data
and WebSockets do the same, and you don't write anything for it.

If one of your own pages is served from another address, name it:

```ts
const app = serve({ define, trustedOrigins: ['https://admin.example.com'] });
```

That page also needs your own CORS middleware to read the answers. A `get` isn't
checked, so a `get` must not change anything. Your own routes aren't checked either.
Webhooks need them open, so check who is calling there yourself.

**Caches.** Pages and server function answers are marked private, so a proxy or a CDN
never keeps one person's page for another. To let one be shared, set the header
yourself: `json(posts, { headers: { 'cache-control': 'public, max-age=60' } })`.

## Your own routes

Your components reach your server through server functions. Use your own routes for
what isn't a call from your app: webhooks, sign-in callbacks from other services,
and health checks. A server function receives files from a form (see
[Files](./data.md#submit-to-a-server-function)).

A request body larger than 10 MB answers 413 everywhere, your own routes included.
`serve({ define, maxBodySize: '25mb' })` changes it.

`app.get`, `app.post`, `app.put`, `app.patch` and `app.delete` add ordinary
endpoints. Return an object to send it as JSON, or return a `Response`:

```ts
app.get('/api/health', () => {
  return { ok: true };
});

app.get('/api/users/:id', (context) => {
  return { id: context.params.id };
});
```

You can put middleware before the handler: `app.get('/api/stats', requireAdmin, handler)`.

To combine Auwla with another server framework, pass requests to `app.fetch`:

```ts
import { Hono } from 'hono';

const backend = new Hono();
backend.get('/api/backend', (context) => context.json({ backend: 'hono' }));
backend.all('*', (context) => app.fetch(context.req.raw, { platform: context.env }));

export default backend;
```

## Server rendering

`app.ssr(App)` renders the page on the server, waits for its data, and sends
complete HTML. The data goes along with the page, so the browser doesn't fetch it
again. The browser then takes over the existing HTML instead of rebuilding it.

You can choose how the page is sent:

```ts
app.ssr(App, { mode: 'stream' });
```

| `mode` | What happens |
| --- | --- |
| `'resolve'` | The default. Wait for all data, then send the page |
| `'stream'` | Send the page straight away, then each part as its data arrives |
| `'shell'` | Send the page with loading states in place of data |

Each request gets its own copy of any module state your components change, so one
user's data never shows up on another user's page.

A component that uses the browser while rendering, such as reading `window`, fails
on the server. The page still works: the browser renders it instead. The page answers
with status 500, so a search engine doesn't index it as an empty page. (In `'stream'`
mode the page has started before its render ends, so its status is already 200.) Put code that
needs the browser in an `$effect` or an event handler, which run only there, or
check `typeof window !== 'undefined'` first.

The build warns about a read it can see in a component's own code, with the file
and line. A read through a helper or a library it can't see; in development with
Node or Bun, Vite's error overlay says which page failed and why.

## Loading route data on the server

A `$routed` function that reads `request`, `state` or `services`, or imports from
`#server/`, runs on the server. The browser asks the server for the result when
you navigate:

```tsx
import { getCurrentUser } from '#server/session';

function AccountPage() {
  const account = $routed(async ({ request }) => {
    return await getCurrentUser(request);
  });

  return <h1>"Hello, {account.name}"</h1>;
}
```

See [Routing](./routing.md#loading-data-before-a-page-shows).

## Tracing

`onTrace` is told about everything the server does for a request: the request
itself, each server function call, each page render and each read of a live value.
Each event says what it was, how long it took and how it ended, so one function
feeds your logs, your metrics or OpenTelemetry:

```ts
const app = serve({
  define,
  onTrace(event) {
    console.log(`${event.requestId} ${event.kind} ${event.name} ${event.outcome} ${event.durationMs.toFixed(1)} ms`);
  },
});
```

| Field | Contents |
| --- | --- |
| `kind` | `'request'`, `'function'`, `'render'` or `'live'` |
| `name` | `GET /path` for a request, the function's name for a call or a live read, the path for a render |
| `requestId` | The request's id, the same for every event of one request |
| `startTime` | When it started, in milliseconds, like `Date.now()` |
| `durationMs` | How long it took. A request or a call counts until its answer starts; a streamed page or a live read goes on after |
| `outcome` | `'ok'` or `'error'`; a render can also end `'redirect'`, `'timeout'` or `'aborted'` |
| `status` | The answer's status, for a request or a call |
| `error` | What was thrown, when something failed |

The request id is the `x-request-id` header your load balancer or proxy sent, so
your logs line up with theirs, or a new random one. Handlers read it as
`context.requestId`, and a page's calls to its own server functions share it.

With OpenTelemetry, each event becomes a span:

```ts
import { SpanStatusCode, trace } from '@opentelemetry/api';

const tracer = trace.getTracer('my-app');

const app = serve({
  define,
  onTrace(event) {
    const span = tracer.startSpan(event.name, {
      startTime: event.startTime,
      attributes: { 'auwla.kind': event.kind, 'auwla.request_id': event.requestId },
    });
    if (event.status !== undefined) span.setAttribute('http.response.status_code', event.status);
    if (event.outcome === 'error') span.setStatus({ code: SpanStatusCode.ERROR });
    span.end(event.startTime + event.durationMs);
  },
});
```

Without `onTrace`, nothing is timed.
