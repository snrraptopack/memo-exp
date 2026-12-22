# Phone features

Things a phone can do besides showing your page: photos, notifications, location, copying, sharing.

**You use the web's own APIs.** There is nothing to install, and the same line works in the browser and in
the native app. Only photos and files need an import, as the web has no good way to ask for them.

**Try them all on your phone** with [Pocket](../examples/pocket/README.md), a small app with a button for
each: `bun run android` in `examples/pocket`.

Signing in, being offline and dark mode are on [their own page](./device.md).

## What you can use

| I want to | Write | Browser | Desktop | Android |
| --- | --- | --- | --- | --- |
| copy text | `await navigator.clipboard.writeText('hello')` | yes | yes | yes |
| paste text | `await navigator.clipboard.readText()` | yes | yes | yes |
| let people pick photos or files | `await pickFiles({ accept: 'image/*' })` | yes | yes | yes |
| let people take a photo | `await takePhoto()` | yes | picks a file | yes |
| show a notification | `new Notification('Ama', { body: 'Hi' })` | yes | yes | yes |
| know where the phone is | `navigator.geolocation.getCurrentPosition(…)` | yes | no | yes |
| share a text or a link | `await navigator.share({ text, url })` | on phones | no | yes |
| buzz | `navigator.vibrate(12)` | some | no | yes |
| open a website, a mail or a call | `<a href="https://…">`, `mailto:`, `tel:` | yes | yes | yes |

## Photos and files

```auwla
import { pickFiles, takePhoto } from '@auwla/universal/files';
import { savePicture } from '#server-functions/pictures';

export function PictureButton() {
  let shown = '';

  async function choose() {
    const [picture] = await pickFiles({ accept: 'image/*', maxSize: 1600 });
    if (picture === undefined) {
      return; // They changed their mind.
    }
    shown = URL.createObjectURL(picture);
    await savePicture(picture);
  }

  return (
    <View>
      <View class="button" onClick=choose>
        <Text>"Add a picture"</Text>
      </View>
      if (shown !== '') {
        <Image class="picture" src=shown alt="" />
      }
    </View>
  );
}
```

- `pickFiles` gives a list, and an empty one when the person picks nothing. With `multiple: true` they can
  pick several. `takePhoto` gives one photo, or `null`.
- Each is the web's own `File`, so you can pass it to a server function.
- **Give a `maxSize` for pictures.** It is the longest side in pixels. A phone's photo is often 5 MB or
  more; at 1600 it is a few hundred KB. `takePhoto` uses 2048 unless you say otherwise. The desktop app
  leaves pictures at their own size.
- Files over 50 MB are refused.
- The phone asks for no permission: the app only sees what the person gave it.

## Notifications

```ts
async function remind() {
  if (await Notification.requestPermission() !== 'granted') return;
  const note = new Notification('Ama', { body: 'See you at six', tag: 'room-7' });
  note.onclick = () => navigate('/r/:code', { params: { code: 'room-7' } });
}
```

- Ask when the person has just done something that explains why, not as the app opens. After two refusals,
  Android stops showing the question.
- One with the same `tag` takes the place of the last, so ten messages from one room don't fill the screen.
- Pressing one brings the app back, and runs `onclick` if the app was still running.
- **Your app must be running to show one.** After someone leaves it, Android lets it go on for a while and
  then stops it. News that must always arrive needs a push from a server, which is not built yet.
- To see whether a device has them, use `typeof Notification !== 'undefined'`.

## Where the phone is

```ts
navigator.geolocation.getCurrentPosition(
  ({ coords }) => { near = [coords.latitude, coords.longitude]; },
  (error) => { failure = error.message; },
  { enableHighAccuracy: true, timeout: 20_000 },
);
```

- The phone asks the person the first time. They can say no, or give only a rough place, so always give the
  second function.
- Without `enableHighAccuracy` the app asks for the rough place only, which is quicker and enough for a town
  or a neighborhood.
- `watchPosition` follows the phone as it moves, while the app is on the screen. Stop it with `clearWatch`.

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

Links that open the app, and notifications from your server. The full list, and the order,
is in the [plan](../wiki7/native-apis.md).
