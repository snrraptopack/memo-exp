# Phone features

Things a phone can do besides showing your page: copying, sharing, buzzing.

**You use the web's own APIs.** There is nothing to import and nothing to install. The same line works
in the browser and in the native app.

Signing in, being offline and dark mode are on [their own page](./device.md).

## What you can use

| I want to | Write | Browser | Desktop | Android |
| --- | --- | --- | --- | --- |
| copy text | `await navigator.clipboard.writeText('hello')` | yes | yes | yes |
| paste text | `await navigator.clipboard.readText()` | yes | yes | yes |
| share a text or a link | `await navigator.share({ text, url })` | on phones | no | yes |
| buzz | `navigator.vibrate(12)` | some | no | yes |
| open a website, a mail or a call | `<a href="https://…">`, `mailto:`, `tel:` | yes | yes | yes |

## Check before you show a button

Not every device can do everything. Where one can't, the API is missing, so you can ask:

```auwla
export function ShareButton({ url }: { url: string }) {
  let canShare = false;

  // In an effect, as the server that renders the page has no phone to ask.
  $effect(() => {
    canShare = 'share' in navigator;
  });

  return (
    <View>
      if (canShare) {
        <View class="button" onClick={() => void navigator.share({ url })}>
          <Text>"Share"</Text>
        </View>
      }
    </View>
  );
}
```

For something small that may be missing, `?.` is enough: `navigator.vibrate?.(12)`.

## Good to know

- **Sharing**: in a browser, `share` ends when the person has picked an app, and fails when they pick
  none. Android doesn't say, so there it ends as soon as the choice is on the screen. Files can't be
  shared from a native app yet.
- **Vibration**: keep it short. 10 to 20 is a light tap, 100 is already strong. A list buzzes and
  pauses in turn: `[100, 50, 100]`.
- **Links** to another site open in the person's browser, and your app stays where it was. Links to your
  own pages (`route-to`) stay in the app.

## Your app gets only what it uses

You don't list these anywhere. The build looks at your finished code and puts in the ones it finds:
their code, and the permissions they need. An app that never shares has no sharing in it.

`auwla android` tells you what it found:

```text
Native APIs the app uses: navigator.clipboard, navigator.share
```

It finds an API by its name after `navigator`, so write it that way:

```ts
navigator.share({ url });        // found
const { share } = navigator;     // found

const device = navigator;
device.share({ url });           // not found: the build can't tell what `device` is
```

If a library brings in one you don't want, leave it out in `native.config.ts`:

```ts
leaveOut: ['vibrate'],
```

## What is coming

Links that open the app, photos, the camera, notifications and location. The full list, and the order,
is in the [plan](../wiki7/native-apis.md).
