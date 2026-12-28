# Getting started

## A new app

```bash
npx auwla-create@latest --template universal            # no server
npx auwla-create@latest --template universal-fullstack  # with a server
```

## An app you already have

Install `@auwla/universal`, and add one line to `vite.config.ts`:

```ts
auwla({ universal: true })
```

Your web app stays as it was, and the same files now build a native app. Its name and its icon go in a
[`native.config.ts`](./reference/settings.md).

## Your first screen

```auwla
export function App() {
  let count = 0;

  <style>
    .page { padding: 24px; }
    .button { padding: 12px 16px; border: 0; border-radius: 10px; color: #ffffff; background-color: #18181b; }
  </style>

  return (
    <main class="page">
      <p>"Pressed {count} times"</p>
      <button class="button" onClick={() => count++}>"Press me"</button>
    </main>
  );
}
```

## Run it

| Where | Command |
| --- | --- |
| in the browser | `npx auwla dev` |
| in a desktop window | `npx auwla desktop` |
| on your Android phone | `npx auwla android` |
| there, with each change as you save it | `npx auwla android --watch` |

Work in the browser first: it is the quickest, and shows each change as you save. The desktop and the phone
show the app as it was when you ran the command, so run it again after a change.

The phone needs [a little setting up](./running/android.md), once.

## Next

- [How it works](./how-it-works.md), to know what is different and why.
- [HTML tags](./writing/html.md), for which tags and styles work.
