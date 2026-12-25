# Security

This page lists what Auwla protects you from on its own, what stays your job, and how
to send a Content Security Policy.

## What Auwla does for you

**Text and attributes are escaped.** `{name}` in markup is always text, never HTML,
on the server and in the browser, and so is an attribute value. A name like
`<script>alert(1)</script>` shows as those characters.

**Data in the page can't end the page's script.** The data a server-rendered page
sends with it is written so that a `</script>` inside a value stays a string.

**Server code stays on the server.** The browser receives a server function's route,
never its code. A component can use `#server` code only inside a `$routed`, which then runs
on the server. Importing it for anything else is a build error
([where it works](./server.md#importing-server-code)). A build serves only
`dist/client`, and the development server refuses requests for the server's files and for
SQLite databases.

**Other websites can't make changes as your user.** A browser sends the user's
cookies even when another website's page makes the request. So a `post`, `put`,
`patch` or `delete` server function answers 403 to a page that isn't yours, before any
middleware runs. Forms, `$routed` data loaded on the server, live data and WebSockets
refuse other websites the same way. To let one of your own front ends at another
address call your functions, name it: `serve({ define, trustedOrigins: [...] })`
([Server](./server-auth.md#signing-users-in)).

**One user's page isn't cached for another.** Pages are sent as
`Cache-Control: private, no-cache`, and server function answers as
`private, no-store`, so a proxy or a CDN keeps neither. A header you set wins.

**Request bodies are limited.** A body over 10 MB answers 413 while it is read, on
every runtime. `serve({ define, maxBodySize: '25mb' })` changes the limit. A request
that hasn't started its answer within 60 seconds answers 504, and a URL with headers over
16 KB answers 431 ([Limits](./deploying.md#bun-and-node)).

**Cookies are safe by default.** `setCookie` writes `HttpOnly`, `SameSite=Lax` and
`Secure` unless you say otherwise. The development server leaves out `Secure` on
plain `http://localhost`, where a browser would drop the cookie.

**Errors don't leak.** A server function that throws answers 500 without its message.
Only what you return with `error()` reaches the browser.

**Input is checked before your function runs**, when you give it an `input` schema.
Input the schema refuses answers 400 and never reaches the function.

## What stays your job

**HTML you insert yourself.** `innerHTML=html` puts `html` into the page as HTML.
Use it only with HTML you made or cleaned yourself, never with what a user typed.

**Links and sources from user data.** Auwla doesn't check URLs. A
`<a href={profile.website}>` whose value is `javascript:…` runs that script when
clicked. Check that a URL from a user starts with `https://` or `http://` before you
show it.

**Everything a server function returns reaches the browser.** So does what `$routed`
returns, and the data a page loaded while the server rendered it: the page carries
that data to the browser, every field, whether the page shows it or not. Return only
what the user may see. Leave password hashes, tokens and other users' data out of
the object, rather than just not showing them.

**Who may call what.** Every server function is a URL anyone can call. Check who is
signed in, and what they may see or change, in the function or its middleware
([Server](./server-middleware.md)). A `get` isn't checked against other websites, so
a `get` must never change anything.

**Live data after a session ends.** A live read runs its middleware again, with the
same cookies, before it sends each new value, and a scheduled `refresh` check does
too. Once the session has ended, say because the person signed out in another tab
or you removed it on the server, the middleware refuses and the read ends with that
answer instead of sending the data. A WebSocket runs its middleware again before
each message the browser sends, and is closed when that refuses. One that only listens
is checked before its room's next message once its last check is 5 seconds old, so it
hears at most 5 seconds more. Signing out in the same
tab is [`reloadData()`](./reference/data.md#reloaddata)'s job.

So keep the session check in middleware, where it runs every time. Keep it quick:
it runs for every reader at every change.

**Your own routes.** `app.post` and the other routes you add aren't checked against
other websites, because webhooks need them open. Check who is calling there, for
example with the webhook's signature.

**Secrets in browser code.** Anything a component imports ends up in the browser's
files. Keep keys in the server's environment and read them in server code only.

**Rate limits**, and letting another website read your answers (CORS), are yours to add
as middleware.

## Content Security Policy

A Content Security Policy tells the browser which scripts and styles the page may
run. Auwla works under a strict one, with a nonce: a random value, new on each
request, that the page's own inline scripts and styles carry and an injected one
can't know.

Send the header from middleware, and give Auwla the same nonce with `nonce` in
`app.ssr`:

```ts
import { serve } from '@auwla/server';
import { define } from './server/define';
import { App } from './src/App.auwla';

const nonces = new WeakMap<Request, string>();
const app = serve({ define });

app.use(async (context, next) => {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  nonces.set(context.request, nonce);

  const response = await next();
  response.headers.set('content-security-policy', [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; '));
  return response;
});

app.ssr(App, { nonce: (request) => nonces.get(request) });

export default app;
```

What the nonce is for, in each render mode:

| Mode | Inline code the page sends |
| --- | --- |
| `'resolve'` (default), streamed or `delivery: 'buffer'` | No inline scripts. The styles of a server-rendered page, if any |
| `'shell'` | No inline scripts. The browser adds a server-rendered page's styles |
| `'stream'` | Small inline scripts that put each part in place as its data arrives, and a server-rendered page's styles |

Your app's own scripts and stylesheets are files, allowed by `'self'`. The data a page
carries is JSON in a `<script type="application/aw+json">`, which no browser runs.

With a nonce, Auwla also writes `<meta property="csp-nonce" nonce="…">` in the page's
head, the same tag Vite uses. The browser keeps the nonce from it for the styles it
adds later.

Each mode is tested in a browser under the policy above
(`packages/vite/tests/csp-built.test.ts`), on a built app. Development isn't tested
under a policy, and Vite adds tools of its own there, so send the header from the
built server only: wrap the middleware in `if (import.meta.env.PROD)`, which the build
sets to `true`.

Not supported yet: Trusted Types (`require-trusted-types-for 'script'`). Auwla puts a
server-rendered page's HTML into the document as a string, which that policy refuses.
