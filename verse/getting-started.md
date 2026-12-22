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

Your web app stays as it was. Its HTML tags do not work in a native app, though: write the parts you want
there with [the components](./writing/components.md).

## Your first screen

```auwla
export function App() {
  let count = 0;

  <style>
    .page { padding: 24px; }
    .button { padding: 12px 16px; border-radius: 10px; background-color: #18181b; }
    .label { color: #ffffff; }
  </style>

  return (
    <View class="page">
      <Text>"Pressed {count} times"</Text>
      <View class="button" role="button" onClick={() => count++}>
        <Text class="label">"Press me"</Text>
      </View>
    </View>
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
- [Components](./writing/components.md), for what to build with.
