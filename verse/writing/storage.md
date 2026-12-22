# Saving on the device

`storage` keeps small values after the app closes. It is the same on every target.

```auwla
import { storage } from '@auwla/universal/storage';

export function Notes() {
  let notes = storage.get<string[]>('notes', []);

  $effect(() => {
    storage.set('notes', notes);
  });

  // …
}
```

| Call | What it does |
| --- | --- |
| `storage.get(key, fallback)` | the saved value, or `fallback` when there is none |
| `storage.set(key, value)` | saves it |
| `storage.remove(key)` | forgets it |
| `storage.has(key)` | whether there is one |

- It saves what JSON can hold: texts, numbers, booleans, lists, plain objects and `null`. Anything else,
  such as a `Date` or a `Map`, stops with an error. Save a date as a number: `date.getTime()`.
- Keep it for small things: settings, a draft, a list of tasks. Not pictures.
- On a server there is nothing saved. In an app with a server, read it in an `$effect`.
- **It is not a safe.** Don't keep passwords or secret keys in it. To keep people signed in, use
  [a cookie](../features/sign-in.md).

In a browser the values are in `localStorage`; in a native app, in a file of the app's own. Removing the app
removes them.
