# Where the phone is

`navigator.geolocation`, in the browser and on Android.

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
  or a neighborhood. An app that uses it nowhere has no permission for the exact place at all.
- What to do after a no is in [What the person allows](./permissions.md).
- `watchPosition` follows the phone as it moves, while the app is on the screen. Stop it with `clearWatch`.
- While the person has Location turned off for the whole phone, the second function hears `POSITION_UNAVAILABLE`. The
  watch goes on, and gives places again once it is turned on.

## While the screen is off

An app that shares someone's way home has to go on in their pocket. `whileHidden` does that, on Android:

```ts
navigator.geolocation.watchPosition(tellAma, showProblem, { whileHidden: 'Ama can see where you are.' });
```

- The text is for the person who holds the phone. Android shows it in a notification as long as it goes on.
- Start it while the app is on the screen. It ends with `clearWatch`, or when the person swipes the app away.
- The build stops until `native.config.ts` allows it, since a library could bring it unnoticed:
  `android: { permissions: ['FOREGROUND_SERVICE_LOCATION'] }`. Google Play asks what the app does with it.
- Browsers ignore it, and stop once the page is hidden.

The [guide](../../docs-next/native/device-apis.md#while-the-screen-is-off) has a whole example.
