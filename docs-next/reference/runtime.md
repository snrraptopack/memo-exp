# Runtime reference

`@auwla/runtime` is the library compiled apps run on. Most of it is called by
compiled code. This page lists what you call yourself.

## `mount`

```ts
import { mount } from '@auwla/runtime';

mount(target, Component, options?): MountedApplication
```

Shows `Component` inside `target`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `target` | `string \| Element` | An element, or the `id` of one |
| `Component` | component | The root component |
| `options.onHydrateError` | `(error, scope) => void` | Called when server HTML doesn't match what the browser would build. `scope` is `'region'` when one part was rebuilt, or `'root'` before the whole app is rebuilt |

If `target` holds HTML rendered by an Auwla server, `mount` takes it over instead of
building new elements.

`mount` can also be the last line of the root component's own file, so you don't
need a separate `main.ts`:

```tsx
// App.auwla
import { mount } from '@auwla/runtime';

export function App() {
  return <h1>"Hello"</h1>;
}

mount('root', App);
```

### `MountedApplication`

| Property | Meaning |
| --- | --- |
| `host` | The element the app is in |
| `nodes` | The app's top-level nodes |
| `mounted` | `false` after `unmount()` |
| `unmount()` | Removes the app, runs every cleanup and stops every effect |

## `HydrationMismatchError`

The error passed to `onHydrateError`.

| Property | Meaning |
| --- | --- |
| `boundary` | Where the mismatch was found |
| `expected` | What the browser expected |
| `actual` | What the server HTML had |

## `@auwla/runtime/hydrate`

The code that takes over server-rendered HTML. Apps with a `serverEntry` get it
automatically. Import it yourself only if you render on a server without the Vite
plugin:

```ts
import '@auwla/runtime/hydrate';
```

## Compiler-provided globals

These are available in every file without an import. The compiler replaces each
call, so they must be called directly: `const run = $effect` is an error.

| Global | Signature | Guide |
| --- | --- | --- |
| `$effect` | `$effect(callback: () => void \| (() => void))` | [Effects](../effects.md) |
| `$cleanup` | `$cleanup(fn: () => void)` | [Effects](../effects.md#cleanup-for-setup-code) |
| `$snapshot` | `const x = $snapshot(value)` | [State](../state-and-derived.md#keeping-the-first-value-with-snapshot) |
| `$fetch`, `$read`, `$track`, `$forms` | | [Data reference](./data.md) |
| `$routed` | | [Router reference](./router.md) |
