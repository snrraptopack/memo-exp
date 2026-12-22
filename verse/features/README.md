# What the device can do

**You use the web's own APIs.** There is nothing to install, and the same line works in the browser and in the native app. Only [photos and files](./photos-and-files.md) and
[the lock](./unlock.md) need an import, as the web has no good way to ask for them.

| I want to | Page | Browser | Desktop | Android |
| --- | --- | --- | --- | --- |
| copy and paste text | [Copy and paste](./clipboard.md) | yes | yes | yes |
| let people pick photos or files | [Photos and files](./photos-and-files.md) | yes | yes | yes |
| let people take a photo | [Photos and files](./photos-and-files.md) | yes | picks a file | yes |
| show a notification | [Notifications](./notifications.md) | yes | yes | yes |
| know where the phone is | [Where the phone is](./location.md) | yes | no | yes |
| share a text or a link | [Share](./share.md) | on phones | no | yes |
| lock the app with a fingerprint | [Lock the app](./unlock.md) | no | no | yes |
| buzz | [Buzz](./vibration.md) | some | no | yes |
| open a website, a mail or a call | [Links out of the app](./links-out.md) | yes | yes | yes |
| keep people signed in | [Signing in](./sign-in.md) | yes | yes | yes |
| know if there is a network | [Being offline](./offline.md) | yes | yes | yes |
| know if the app is in front | [Leaving and coming back](./app-lifecycle.md) | yes | yes | yes |
| follow the dark look | [Dark mode](./dark-mode.md) | yes | stays light | yes |
| know the size of the window | [The size of the window](./window-size.md) | yes | yes | yes |

**Try them on your phone** with [Pocket](../../examples/pocket/README.md), a small app with a button for each: `bun run android` in `examples/pocket`.

## Check before you show a button

Where a device can't do something, the API is missing, so you can ask: `'share' in navigator`. [Share](./share.md#show-the-button-only-where-it-works) has a whole example. For something small, `?.` is enough: `navigator.vibrate?.(12)`.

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

If a library brings in one you don't want, leave it out in [`native.config.ts`](../reference/settings.md):

```ts
leaveOut: ['vibrate'],
```

## What is coming

Links that open the app, and notifications from your server. The full list, and the order, is in the [plan](../../wiki7/native-apis.md).
