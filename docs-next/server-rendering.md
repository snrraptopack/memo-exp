# Server rendering

`app.ssr(App)` renders the page on the server, waits for its data, and sends
complete HTML. The data goes along with the page, so the browser doesn't fetch it
again. The browser then takes over the existing HTML instead of rebuilding it.

This guide covers the whole document. To return markup for one part of an
existing page, use [a server-rendered component](./server-components.md).

## Render modes

The mode controls when the document becomes visible and which parts have data
on first paint. This registration streams HTML for `App`.

```ts
app.ssr(App, { mode: 'stream' });
```

| `mode` | First HTML | What happens next |
| --- | --- | --- |
| `'resolve'` | The default. Wait for the render's data and send the page with its data | The browser takes over the rendered HTML |
| `'stream'` | Send the shell and loading states once the route is ready | Send each region as its data arrives |
| `'shell'` | Send the shell with its loading states | The browser takes over and loads data that's still pending |

All three modes prepare the route first. A `$routed` check can redirect or
choose a response status before the document starts. In `'stream'` mode, use
[loading boundaries](./data.md#loading-data) around the parts whose data can
arrive separately.

## Policy by page root

Set an application default with `serve({ define, render: { mode: 'resolve' } })`.
The policy passed to `app.ssr` takes precedence for that root. Here `/reports/*`
streams from `Reports` and the remaining pages use `App`.

```ts
app.ssr(App);
app.ssr('/reports/*', Reports, { mode: 'stream' });
```

`delivery: 'buffer'` holds the output until rendering finishes. With buffered
delivery, a `'stream'` render waits for its data like `'resolve'`. Leave delivery
streamed when you want progressive HTML. `timeout` sets the data-settling budget
in milliseconds, and `deadline` covers the whole render, including route
preparation. See the [render policy reference](./reference/server.md#renderpolicy).

## HTML-only output

When Auwla can prove a page needs no code in the browser, it can deliver HTML
and CSS alone. A page with fixed content can be rendered at build time. A page
that needs request data can still be HTML-only, with the server rendering it on
each request. Those request-time pages wait for their data before answering.

## Forms before JavaScript loads

A form rendered by `app.ssr()` can submit as soon as its HTML arrives. Both
`action={createNote}` and `action={$forms(createNote)}` run the same server
function, including its middleware and input validation. See the full
[`$forms(createNote)` example](./server-functions.md#forms).

After a successful native submission, the direct action redirects back to
the document by default. The `$forms` action can render the submitted result
and show validation errors in the returned page. If the function returns a
redirect, the browser follows it with either action. The hydration payload
includes only the submitted fields the component reads through `form.values`.

## Request isolation

Each request gets its own copy of mutable module state in the compiled
application. A service or a third-party package can still hold shared state
across requests. Keep the signed-in user and other request data in
[request state](./server-middleware.md#request-state).

## Browser APIs during rendering

A component that uses the browser while rendering, such as reading `window`, fails
on the server. The page still works: the browser renders it instead. The page answers
with status 500, so a search engine doesn't index it as an empty page. (In `'stream'`
mode the page has started before its render ends, so its status is already 200.) Put code that
needs the browser in an `$effect` or an event handler, which run only there, or
check `typeof window !== 'undefined'` first.

The build warns about a read it can see in a component's own code, with the file
and line. A read through a helper or a library it can't see; in development with
Node or Bun, Vite's error overlay says which page failed and why.

## Fetching from a helper

If a component uses `$read` with a helper that calls ordinary `fetch`, pass
the helper an absolute URL when rendering on the server. The browser can
resolve a path like `/api/me` against the document URL. On the server, a
plain `fetch` call needs the full URL, such as `https://api.example.com/me`.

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

### Reusing public route data

A route can also call a [server function](./server-functions.md) and save the
result in `routeState`. This article route stores the result under its path
so a later visit in the same browser session can reuse it.

```tsx
import { getArticle } from '#server-functions';

export function ArticlePage() {
  const article = $routed(({ params, url, routeState }) => {
    const path = url.pathname;
    const cached = routeState[path] as ReturnType<typeof getArticle> | undefined;
    if (cached) {
      return cached;
    }

    const page = getArticle(params.slug);
    routeState[path] = page;
    return page;
  });

  return <h1>article.title</h1>;
}
```

On the first request, Auwla renders the article on the server and gives the
browser the prepared value and its serializable route state. A later visit can
reuse that state. Route data goes to the browser, so return the fields the page
needs and keep request-only credentials on the server.
