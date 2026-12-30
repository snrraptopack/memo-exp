# `navigator`

| Name | What it does | Browser | Desktop | Android |
| --- | --- | --- | --- | --- |
| [`onLine`](../features/offline.md) | whether there is a network | yes | yes | yes |
| [`language`, `languages`](#languages) | what the person reads | yes | yes | yes |
| [`clipboard`](../features/clipboard.md) | copies and pastes text | yes | yes | yes |
| [`share()`, `canShare()`](../features/share.md) | sends something with another app | on phones | no | yes |
| [`geolocation`](../features/location.md) | where the phone is | yes | no | yes |
| [`permissions`](../features/permissions.md) | what the person allows the app | yes | yes | yes |
| [`vibrate()`](../features/vibration.md) | a buzz | some | no | yes |
| [`contacts`](../features/contacts.md) | someone the person chooses | some | no | yes |
| [`wakeLock`](../features/screen-on.md) | keeps the screen on | yes | no | yes |
| [`getBattery()`](../features/battery.md) | how full it is | some | no | yes |
| `userAgent` | `'Auwla'` in a native app | yes | yes | yes |

Each link has the whole of it, with an example. What else a phone can do has no place in `navigator`, on the web either:
[notifications](../features/notifications.md), [photos and files](../features/photos-and-files.md) and
[the lock](../features/unlock.md).

## Ask before you use one

What a device can't do is missing from `navigator`. So you never ask which device it is:

```ts
// Not like this.
if (navigator.userAgent.includes('Android')) showShare = true;
```

```ts
// Like this.
if ('share' in navigator) showShare = true;
```

For something small, `?.` is enough: `navigator.vibrate?.(12)`.

**Write the name after `navigator`.** That is how the build finds what to put in the app, with the permission it needs:

```ts
navigator.share({ url });        // found
const { share } = navigator;     // found

const device = navigator;
device.share({ url });           // not found
```

## Languages

```ts
const greeting = navigator.language.startsWith('fr') ? 'Bonjour' : 'Hello';
```

`languages` has all of them, the preferred one first. `toLocaleString()` uses the person's language by itself:
[Dates and numbers](../writing/dates-and-numbers.md).

## What is not there

`serviceWorker`, `mediaDevices`, `storage`, `bluetooth`, `credentials` and `sendBeacon()`.
An app needs no service worker to [work offline](../features/offline.md).
