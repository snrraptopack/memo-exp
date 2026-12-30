# What the person allows

You don't list permissions, and you don't ask for them in a step of their own. **Use the feature, and the phone asks the person the first
time.** The build finds which permissions that takes and puts them in the app:

```ts
navigator.geolocation.getCurrentPosition(
  ({ coords }) => { near = [coords.latitude, coords.longitude]; },
  (error) => { failure = error.message; },
);
```

`auwla android` tells you which ones the app has, and which file each comes from:

```text
Permissions the app has for them:
  ACCESS_COARSE_LOCATION  navigator.geolocation, in src/pages/Map.auwla
  VIBRATE                 navigator.vibrate, in src/pages/Map.auwla (given without asking)
```

Only two features ask the person: [where the phone is](./location.md) and [notifications](./notifications.md), the server's too. The others need no
permission, or one that Android gives by itself.

## Ask at the right moment

People say yes when they see why. Ask on the button that needs it, not as the app opens.

```ts
// Not like this, in main.ts: a question before the person has seen anything.
void Notification.requestPermission();
```

```tsx
// Like this.
<button type="button" onClick={remindMe}>"Remind me"</button>
```

## Say why

Give the reason in [`native.config.ts`](../reference/settings.md), as a sentence for the person:

```ts
export default defineNative({
  name: 'Ride',
  reasons: {
    location: 'To show the bikes near you.',
    notification: 'To tell you when your bike is charged.',
  },
});
```

Android shows it to someone who said no before, ahead of asking again.

## Look before you ask

`navigator.permissions` says what the person has allowed, and asks them nothing:

```ts
const { state } = await navigator.permissions.query({ name: 'geolocation' });
```

| `state` | What it means |
| --- | --- |
| `granted` | They allowed it. |
| `prompt` | The phone will ask when you use it. |
| `denied` | They said no twice. The phone asks no more, and using it fails at once. |

The names are `geolocation`, `notifications`, `clipboard-read`, `clipboard-write` and `persistent-storage`. What `query` gives has
`onchange`, which runs when they answer a question, or come back from the phone's settings with another choice.

## When the answer was no

After the second no, only the phone's settings can change it. Offer to open them:

```auwla
import { canOpenSettings, openSettings } from '@auwla/universal/permissions';

export function NoPlace() {
  return (
    <section>
      <p>"Ride doesn't know where you are."</p>
      if (canOpenSettings()) {
        <button type="button" onClick={() => openSettings()}>"Open settings"</button>
      }
    </section>
  );
}
```

`canOpenSettings()` is false in a browser and on the desktop, which have no such page. The app must work without the permission too: a
map can let the person type where they are.

## Leave one out

A library may use something you don't want in your app. `leaveOut` takes the feature out, with its permission:

```ts
leaveOut: ['location'],
```

[Pocket](../../examples/pocket/README.md) has a button for all of this.
