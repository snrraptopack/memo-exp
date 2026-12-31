# What the device can do

**You use the web's own APIs.** There is nothing to install, and the same line works in the browser and in the native app. Only [photos and files](./photos-and-files.md),
[the lock](./unlock.md) and [the phone's settings](./permissions.md#when-the-answer-was-no) need an import, as the web has no good way to ask for them.

| I want to | Page | Browser | Desktop | Android |
| --- | --- | --- | --- | --- |
| copy and paste text | [Copy and paste](./clipboard.md) | yes | yes | yes |
| let people pick photos or files | [Photos and files](./photos-and-files.md) | yes | yes | yes |
| let people take a photo | [Photos and files](./photos-and-files.md) | yes | picks a file | yes |
| show a notification | [Notifications](./notifications.md) | yes | yes | yes |
| tell people something while the app is closed | [From your server](./notifications.md#from-your-server-while-the-app-is-closed) | Safari | no | yes |
| know where the phone is | [Where the phone is](./location.md) | yes | no | yes |
| share a text or a link | [Share](./share.md) | on phones | no | yes |
| lock the app with a fingerprint | [Lock the app](./unlock.md) | no | no | yes |
| know what the person allows | [What the person allows](./permissions.md) | yes | yes | yes |
| let people choose a contact | [Choose a contact](./contacts.md) | some | no | yes |
| keep the screen on | [Keep the screen on](./screen-on.md) | yes | no | yes |
| know how full the battery is | [The battery](./battery.md) | some | no | yes |
| buzz | [Buzz](./vibration.md) | some | no | yes |
| open a website, a mail or a call | [Links out of the app](./links-out.md) | yes | yes | yes |
| open the app from a link in a message | [Links into the app](./links-out.md#links-into-the-app) | the website | no | yes |
| keep people signed in | [Signing in](./sign-in.md) | yes | yes | yes |
| know if there is a network | [Being offline](./offline.md) | yes | yes | yes |
| know if the app is in front | [Leaving and coming back](./app-lifecycle.md) | yes | yes | yes |
| follow the dark look | [Dark mode](./dark-mode.md) | yes | stays light | yes |

**Try them on your phone** with [Pocket](../../examples/pocket/README.md), a small app with a button for each: `bun run android` in `examples/pocket`.

## Check before you show a button

Where a device can't do something, the API is missing, so [you can ask](../web/navigator.md#ask-before-you-use-one):
`'share' in navigator`. [Share](./share.md#show-the-button-only-where-it-works) has a whole example.

## Your app gets only what it uses

You don't list these anywhere. The build looks at your finished code and puts in the ones it finds:
their code, and the permissions they need. An app that never shares has no sharing in it.

`auwla android` tells you what it found:

```text
Native APIs the app uses: navigator.clipboard, navigator.geolocation

Permissions the app has for them:
  ACCESS_COARSE_LOCATION  navigator.geolocation, in src/pages/Map.auwla
```

The person is asked the first time you use one: [What the person allows](./permissions.md).

It finds an API by [its name after `navigator`](../web/navigator.md#ask-before-you-use-one), so write it that way.

If a library brings in one you don't want, leave it out in [`native.config.ts`](../reference/settings.md):

```ts
leaveOut: ['vibrate'],
```

## Something that is not here

Write it yourself, in a folder of your app: [Your own native code](../../docs-next/native/plugins.md).

## What is coming

How the phone is held and moved, scanning a code, and the camera inside your page. The full list, and the order, is in the [plan](../../wiki7/native-apis.md).
