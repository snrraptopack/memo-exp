# Saving on the device

`localStorage` keeps small values after the app closes. It is the browser's own, on every target.

```auwla
export function Notes() {
  let notes: string[] = JSON.parse(localStorage.getItem('notes') ?? '[]');

  $effect(() => {
    localStorage.setItem('notes', JSON.stringify(notes));
  });

  // …
}
```

- It keeps texts. Save anything else with `JSON.stringify`, and read it with `JSON.parse`. A `Date` comes back as a
  text, so save it as a number: `date.getTime()`.
- Keep it for small things: settings, a draft, a list of tasks. Not pictures.
- **A server has none.** In an app with a server, read it in an `$effect`, which runs on the device alone.
- **It is not a safe.** Don't keep passwords or secret keys in it. To keep people signed in, use
  [a cookie](../features/sign-in.md).

A native app has the values in a file of its own. Removing the app removes them.
