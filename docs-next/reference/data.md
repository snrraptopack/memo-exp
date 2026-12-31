# Data reference

`@auwla/data`. `$fetch`, `$read`, `$track` and `$forms` are also available
in every file without an import. Guide: [Data](../data.md).

## `$fetch`

```ts
$fetch<T>(url: string | URL | null, options?: FetchOptions): T
$fetch<T>(url: string | URL | null, options: FetchOptions & { method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' }): Promise<T>
$fetch(url: string | URL | null, options: FetchOptions & { validate: Schema }): Output<Schema>
```

- With `GET` (the default), returns the parsed response as a value. Reads wait
  while it loads.
- With any other method, returns a promise.
- With `null` as the URL, nothing is sent and the value is `null`.
- A URL built from state is fetched again when that state changes.

### `FetchOptions`

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `method` | `'GET' \| 'POST' \| 'PUT' \| 'PATCH' \| 'DELETE' \| 'HEAD' \| 'OPTIONS'` | `'GET'` | HTTP method |
| `body` | JSON value, `FormData`, `URLSearchParams`, `Blob`, `ArrayBuffer` | | An object or array is sent as JSON. Not allowed with `GET` or `HEAD` |
| `query` | `Record<string, string \| number \| boolean \| null \| array>` | | Query parameters |
| `headers` | `HeadersInit` | | Request headers |
| `validate` | Standard Schema | | Checks the response. A mismatch is an error with `kind: 'validation'` |
| `signal` | `AbortSignal` | | Cancels the request |
| `key` | `string \| (string \| number \| boolean \| null)[]` | method and URL | Requests with the same key share one response |
| `cache` | `'active' \| { scope: 'app' } \| false` | `'active'` for `GET`, `false` otherwise | See below |

### `cache`

| Value | Behaviour |
| --- | --- |
| `'active'` | Readers of the same request share one response. It's dropped when nothing reads it any more |
| `{ scope: 'app' }` | Kept after its readers go away, for the life of the app. Coming back to a page shows the data at once |
| `false` | Never shared. Every call sends its own request |

## `$read`

```ts
$read<T>(promise: PromiseLike<T>): T
```

Turns a promise into a value that works like `$fetch`'s: reads wait, and `Group`,
`suspend` and `$track` work with it.

## `$track`

```ts
$track(value): TrackedValue
```

Takes a value from `$fetch`, `$read` or a server function.

| Property | Type | Meaning |
| --- | --- | --- |
| `status` | `'idle' \| 'pending' \| 'success' \| 'error'` | |
| `pending` | `boolean` | Waiting for the first value |
| `refreshing` | `boolean` | Reloading while the old value is still shown |
| `streaming` | `boolean` | A live or streaming connection is open |
| `error` | `RequestError \| null` | |
| `id` | `string` | Identifies the current request |
| `refresh()` | `() => Promise<T>` | Sends the request again |
| `abort()` | `() => void` | Cancels the current request |
| `onSuccess(fn)` | `(fn: (data, id) => void) => () => void` | Runs `fn` once when this request succeeds. Returns a function that stops listening |
| `onError(fn)` | `(fn: (error, id) => void) => () => void` | Runs `fn` once when this request fails |

Given a `$forms` result, `$track` returns the same properties except `refresh`,
`abort` and `streaming`. Given a WebSocket connection, it returns `status`
(`'connecting' \| 'open' \| 'closed' \| 'error'`) and `error`.

## `$forms`

```ts
$forms(action: (fields: FormData) => Result | Promise<Result>): FormSource<Result>
$forms({ schema, action: (fields: Output<Schema>) => Result | Promise<Result> }): FormSource<Result>
$forms(serverFunction): ServerFormSource<Result>
```

| Property | Type | Meaning |
| --- | --- | --- |
| `submit(input)` | `(input: SubmitEvent \| FormData) => void` | With an event, stops the page reload and reads the form |
| `pending` | `boolean` | The action is running |
| `errors` | `FormError[]` | Problems from the last attempt |
| `hasResult` | `boolean` | The last attempt succeeded |
| `result` | `Result \| undefined` | What the action returned |

`FormError` is `{ kind: 'parse', message, path? }` for schema problems, or
`{ kind: 'submit', message, cause? }` when the action failed.

A `ServerFormSource` can be bound as `<form action=form>` and also exposes
`values`, a read-only record of submitted text. Its SSR payload carries
the fields the component reads.
See [server-function forms](../server-functions.md#forms).

## `Group`

```auwla
<Group pending=Component error=Component suspend>
  <Content />
</Group>
```

| Prop | Type | Meaning |
| --- | --- | --- |
| `pending` | component, `() => markup`, or markup | Shown where data is read, while it loads |
| `error` | component receiving `{ error, retry }` | Shown where data is read, if loading failed |
| `suspend` | `true` | Hold everything inside until all of it has loaded |

`Group` adds no element. Inner `Group`s inherit the settings they don't set.

Without an `error` in any `Group` around it, data that could not be loaded leaves the page as it was: `pending`, or the
data from before. The failure is reported to the console, and a request that failed because of the network or the server is
[sent again by itself](../data.md#without-an-error-component).

### `ErrorPolicyComponentProps`

The props of an `error` component.

| Prop | Meaning |
| --- | --- |
| `error.message` | A message you can show |
| `error.kind` | `'request'` for failed data, `'module'` when a page's code failed to load, `'crash'` for an error thrown while building |
| `retry()` | Tries again |

## `suspend`

An attribute for any element or component inside a `Group`. The element appears
only when everything inside it has loaded. Until then, the `Group`'s `pending`
shows in its place.

If a request inside fails, the `Group`'s `error` shows instead, and stays until
`retry()` is called or a request inside changes, such as `$fetch('/users/' + id)`
after `id` changes. A value inside that only changes what's shown, like a clock,
sends nothing again.

## `reloadData`

```ts
import { reloadData } from '@auwla/data';

reloadData(): void
```

Call it after signing in or out to reload data for the current user.

- Every read on screen, live ones included, drops its data and shows its loading
  state until the new answer arrives. Nothing shows the previous person's data
  meanwhile.
- Data kept with `cache: { scope: 'app' }` is forgotten.
- The page shown prepares its `$routed` data again and is built anew at the same
  URL, so state in it, such as a half-typed form, starts over. What's outside every
  route, like a header above them, keeps its state but loads its data again.
- A `$routed` loader still receives its existing `routeState` object. If it caches
  data that depends on the signed-in user, make a change of user a cache miss.
  See [Caching data between visits](../routing.md#caching-data-between-visits).

## `RequestError`

The error for failed requests.

| Property | Meaning |
| --- | --- |
| `message` | The response body's `message` if it has one, otherwise `Request failed with status …`. `Network request failed` when the request never reached the server, in every browser and on the server |
| `kind` | `'http'`, `'network'`, `'decode'`, `'validation'` or `'promise'` |
| `cause` | For `'network'`, the browser's own error, such as `TypeError: Failed to fetch` |
| `status` | The HTTP status, or `null` |
| `statusText` | The HTTP status text, or `null` |
| `data` | The parsed error body |
| `issues` | Schema problems, when `kind` is `'validation'` |
