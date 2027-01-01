# Router reference

`@auwla/router`. Guide: [Routing](../routing.md).

## Markup

| Attribute | Goes on | Meaning |
| --- | --- | --- |
| `route="/path"` | Any element or component | Shown only while the path matches |
| `route-status={404}` | An element or component with `route` | The server's response status when it shows. A number from 200 to 599 |
| `route-to="/path"` | `<a>` | Becomes `href`, and navigates without a reload |
| `route-to={{ path, params, query, hash }}` | `<a>` | A link with parameters |

### Path patterns

| Pattern | Matches |
| --- | --- |
| `/about` | Exactly `/about` |
| `/products/:id` | `/products/42`, with `params.id === '42'` |
| `/files/*` | Anything below `/files/`, with the rest in `params['*']` |
| `/*` | Anything no other route matched |
| `/` inside a route | The enclosing route's own path |

A route inside another route adds to its path. The most specific match wins.

Rules:

- A `route` value is a static string starting with `/`.
- A route element can't also have a `key`.
- Two routes that match the same paths, like `/a/:x` and `/a/:y`, are an error.
- A catch-all can't have routes inside it.
- `route-to` goes on `<a>` only, without `href` or spread props, and must name a
  route the app declares.

## `route`

The current location. Reading it from a component updates the component when you
navigate.

| Property | Type |
| --- | --- |
| `params` | `Record<string, string>` |
| `query` | `URLSearchParams`-like: `get`, `getAll`, `has`, `keys`, `entries`, `size` |
| `pathname` | `string` |
| `search` | `string` |
| `hash` | `string` |
| `href` | `string` |
| `state` | The `state` passed to `navigate` |
| `navigationType` | How you got here |
| `matched` | The deepest matched route, or `null` |
| `matches` | Every matched route |
| `pending` | `true` while the next page loads |
| `next` | The page that's loading (`href`, `pathname`, `search`, `hash`), or `null` |

### Attributes Auwla sets

| Attribute | On | When |
| --- | --- | --- |
| `aria-current="page"` | A `route-to` link | Its path is the page shown, unless you set `aria-current` |
| `aria-busy="true"` | Any link to the page loading | While that page loads, unless you set `aria-busy` |
| `data-navigating` | `<html>` | While the router waits for the next page's route data or code |

See [Showing that a page is loading](../routing.md#showing-that-a-page-is-loading)
for CSS and `.auwla` examples.

## `navigate`

```ts
navigate(path: string, options?: NavigateOptions)
```

| Option | Meaning |
| --- | --- |
| `params` | Values for `:name` parts. Required when the path has them |
| `query` | Query parameters |
| `hash` | Hash, without `#` |
| `state` | Any value, read back as `route.state` |
| `replace` | `true` to replace the current history entry |

## `navigateRelative`

```ts
navigateRelative(path: string, options?: NavigateOptions & { from?: string })
```

Navigates relative to the current path, or to `from`. From `/posts/7`, `'./edit'`
goes to `/posts/7/edit`.

## `back`, `forward`

```ts
back()
forward()
```

## `blockNavigation`

```ts
blockNavigation(blocker: (navigation) => boolean | void | RouteRedirect): () => void
```

Runs before every navigation. Return `false` to cancel it, a `redirectRoute(...)` to
go somewhere else, or nothing to allow it. `navigation` has `from`, `to` and `type`.
Returns a function that removes the blocker. The blocker must be synchronous.

## `subscribeNavigation`

```ts
subscribeNavigation(listener: (event) => void): () => void
```

Called as each navigation progresses. `event.phase` is `'start'`, `'prepare'`,
`'redirect'`, `'blocked'`, `'error'` or `'complete'`. `event.navigation` has `from`
and `to`. On `'error'`, `event.retry()` tries the navigation again.

The returned function removes the listener. See the
[menu example](../routing.md#reacting-to-completed-navigation) for using it as
an effect cleanup.

## `ScrollRestoration`

```tsx
import { ScrollRestoration, type ScrollContext, type ScrollDecision } from '@auwla/router';

function topOnLink({ type }: ScrollContext): ScrollDecision {
  return type === 'push' ? 'top' : 'default';
}

<ScrollRestoration policy=topOnLink>
  <Page route="/page" />
</ScrollRestoration>
```

You don't need `<ScrollRestoration>` for normal default behavior. When used,
`policy` accepts `'default'`, `'top'`, `'preserve'`, or a `ScrollDecision`
object. It can also be a function from `ScrollContext` to `ScrollDecision`.
The context supplies the destination `url`, the navigation `type` (`'load'`,
`'push'`, `'replace'`, or `'pop'`), and a `transition` boolean.

Note that a static `policy="top"` also applies to `'load'` (browser refreshes)
and `'pop'` (Back/Forward), overriding the browser's restored scroll position on
refresh. Return `'top'` only for `type === 'push'` if reloads should keep their
position.

An object can set `position` (`'default'` or `'top'`), `behavior` (`'instant'`
or `'smooth'`), `timing` (`'before-transition'` or `'after-transition'`), and
`delay` in milliseconds. The delay starts when the animation finishes with
`'after-transition'`, or when the destination content is ready otherwise.
See [Scroll position](../routing.md#scroll-position) for nested policies and
examples.

## `$routed`

```ts
const value = $routed(async (context) => { … })
```

Available without an import. Prepares data for the route that shows the component.
The navigation waits for it, and the previous page stays on screen meanwhile.

| `context` property | Meaning |
| --- | --- |
| `params` | Path parameters |
| `query` | Query parameters |
| `url` | The full URL |
| `routeState` | Mutable, in-memory cache object for this route definition and loader in the current router |
| `signal` | Aborted when the navigation is cancelled |
| `request` | The request. Server only |
| `state` | The server's per-request state. Server only |
| `services` | The server's services. Server only |
| `platform` | Runtime extras. Server only |

Reading `request`, `state`, `services` or `platform`, or importing from `#server/`,
makes it run on the server. The function is moved out of the component, so it
can't use the component's variables.

Each time the router prepares the route, the loader can read and write the same
`routeState` object. Use keys for the parameters or query values that affect the
result. A new document gets a fresh router. SSR can seed the router with the
prepared result and JSON-serializable `routeState` from the initial HTML.
See [Caching data between visits](../routing.md#caching-data-between-visits).

| It returns | Then |
| --- | --- |
| A value | The page shows, reading it |
| `redirectRoute(…)` | The navigation goes there instead |
| `error(body, { status })` from `@auwla/server`, or any `Response` that isn't 2xx | The route and the routes inside it don't show. What matches without them shows at the same URL, usually `route="/*"`, and the server answers with `status` |

## `redirectRoute`

```ts
redirectRoute(to: string | URL, options?: { replace?: boolean; state?: unknown }): RouteRedirect
```

Return it from `$routed` or a blocker to go somewhere else.

## Generated types

`.auwla/routes.d.ts` lists your app's routes. With it in your `tsconfig.json`,
`route-to` and `navigate` suggest your routes and check their `params`.
