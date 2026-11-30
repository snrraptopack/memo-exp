# Utils reference

`@auwla/utils`: optional helpers.

```bash
npm install @auwla/utils
```

## Request state

Shortcuts for the most used `$track` properties. Each takes a value from `$fetch`,
`$read` or a server function.

| Function | Returns |
| --- | --- |
| `pending(value)` | `true` while waiting for the first value |
| `refreshing(value)` | `true` while reloading with the old value shown |
| `streaming(value)` | `true` while a live or streaming connection is open |
| `status(value)` | `'idle'`, `'pending'`, `'success'` or `'error'` |
| `error(value)` | The `RequestError`, or `null` |

```tsx
import { refreshing } from '@auwla/utils';

export function Rates() {
  const rates = $fetch<{ usd: number }>('/api/rates');

  return (
    <p class={refreshing(rates) ? 'stale' : ''}>
      "1 USD = {rates.usd} GHS"
    </p>
  );
}
```

## `optimistic`

```ts
const run = optimistic({ action, apply, reconcile?, source? });
run(payload, { id? });
```

Changes the page right away, and undoes the change if the request fails.
Guide: [Optimistic updates](../data.md#optimistic-updates).
For live reads, see [Optimistic changes to live data](../server-live.md#optimistic-changes-to-live-data).

| Option | Meaning |
| --- | --- |
| `action(payload)` | Sends the request. Must start a new request each call, and return a promise, a `$fetch` value or a server function result |
| `apply(payload, operationId)` | Makes the change now. Returns a function that undoes it, which receives the error |
| `reconcile(saved, payload, operationId)` | Optional. Runs when the request succeeds, with its result |
| `source` | Optional. Live data to hold steady while the request is in flight, so a live update doesn't overwrite the change |

`run` returns whatever `action` returned.

Pass `{ id }` to group calls that change the same thing. When several calls with
the same `id` overlap, `reconcile` runs once, with the result of the latest call.
