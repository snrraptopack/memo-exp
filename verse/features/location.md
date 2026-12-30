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
