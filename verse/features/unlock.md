# Lock the app with a fingerprint

Ask the phone whether its owner is the one holding it, with a fingerprint, a face or the phone's PIN.

```ts
import { canUnlock, unlock } from '@auwla/universal/unlock';

async function open() {
  if (await unlock({ reason: 'Open your journal' })) {
    locked = false;
  }
}
```

- `canUnlock()` says whether the phone has any of the three set. In a browser and on the desktop it is
  always false, and so is it on a phone without a PIN. Ask it before you offer a lock.
- `unlock()` gives `true`, or `false` when the person turns away or is not recognized. The phone shows
  `reason` above its question.
- The app never sees the finger or the PIN.
- **It guards the screen, not the data.** What the app has saved is not made secret by it.

## Lock when the person leaves

```ts
document.addEventListener('visibilitychange', () => {
  if (asking) return;
  if (document.visibilityState === 'hidden') locked = true;
  else if (locked) void open();
});
```

Keep the `asking` check, and set it while `unlock()` waits: on some phones the question covers the app, which
then looks like leaving it.

If the person takes the PIN off their phone, `canUnlock()` turns false. Let them in then, or they can never
open the app again.

## Keep it out of the list of open apps

Android shows a picture of each app there. To leave yours blank:

```ts
import { hideWhenAway } from '@auwla/universal/unlock';

hideWhenAway(true);
```

Before Android 13 this stops screenshots too.

[Dusk](../../examples/dusk/README.md) does all of this.
