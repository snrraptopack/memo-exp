# News From Your Server (Push)

Ama presses the alarm button in your app. Kofi's phone is in his pocket, and your app isn't open on it. A few seconds later his phone buzzes: "Ama needs you". He taps it, and your app opens on her alert.

That is **push**: your server sends a message, and the phone shows it **while your app is closed**.

You need no Firebase project, no Google account, no key file and no Java. It is the web's own push, written in JavaScript on both sides, and one call on your server reaches phones and browsers alike.

This page starts from nothing. Each file is complete, so you can copy it into your app.

**On this page**

1. [Which kind of notification do you need?](#which-kind-of-notification-do-you-need)
2. [How push works](#how-push-works)
3. [Step 1: make your keys](#step-1-make-your-keys)
4. [Step 2: ask the person, and get the phone's address](#step-2-ask-the-person-and-get-the-phones-address)
5. [Step 3: save the address on your server](#step-3-save-the-address-on-your-server)
6. [Step 4: send a message](#step-4-send-a-message)
7. [Step 5: a button to turn it on and off](#step-5-a-button-to-turn-it-on-and-off)
8. [Try it](#try-it)
9. [What a message can say](#what-a-message-can-say)
10. [Ring in place of a notification](#ring-in-place-of-a-notification)
11. [When it is delivered](#when-it-is-delivered)
12. [Where it works](#where-it-works)
13. [Mistakes to avoid](#mistakes-to-avoid)
14. [When something goes wrong](#when-something-goes-wrong)

---

## Which kind of notification do you need?

| You want to tell the person | Use |
| --- | --- |
| something your app itself knows, while it is running: a download is done, a timer ran out | [`new Notification()`](./device-apis.md#notifications). No server is needed |
| something your **server** knows, whether or not the app is open: a message, an alert, a delivery | Push, which this page is about |

An app that was left can't be counted on to run: Android stops it after a while to save battery. So "check for news every minute" does not work in a closed app. Your server has to speak first.

---

## How push works

Four parties take part:

```text
 1. Your page     asks the phone:      "May my server send you news?"
 2. The phone     gives an address:    https://fcm.googleapis.com/fcm/send/epOwaCs7…
 3. Your page     gives that address to your server, which saves it.

 later, with the app closed:

 4. Your server   sends a message to that address.
 5. Google        brings it to the phone.
 6. The phone     shows it. A press opens your app at the page the message names.
```

- **The address** belongs to one app on one phone. It is called a **subscription**, and it comes with two small keys.
- **Why Google?** A phone keeps one connection open, to Google, and all apps share it. That saves its battery. Safari does the same through Apple.
- **Can Google read the messages?** No. Your server locks each one with the phone's keys, and only that phone can open it.
- **Can anyone else send to the address?** No. Your server signs each message with its own private key, and the phone agreed to that one server.

---

## Step 1: make your keys

Your server needs a pair of keys, once for the whole app. In your project's folder, run:

```sh
npx auwla push-keys
```

It prints a pair, different every time:

```text
PUSH_PUBLIC_KEY=BGC3CC11PEt39Dw1WYTZA5kAvdAg_E6w6di71…
PUSH_PRIVATE_KEY=LhHsh0-LZutvWQkT5Yc4yBV5aZ…
```

**The public key** goes into your code. Anyone may see it:

```ts
// src/push-key.ts
export const PUSH_PUBLIC_KEY = 'BGC3CC11PEt39Dw1WYTZA5kAvdAg_E6w6di71…';
```

**The private key** is a secret. Whoever has it can send to all of your users. Put it where your server keeps its other secrets, such as its database password, and never in your code or in Git.

On your own PC that place is a file called `.env`, beside `package.json`:

```text
PUSH_PRIVATE_KEY=LhHsh0-LZutvWQkT5Yc4yBV5aZ…
```

Then make sure of two things:

- `.gitignore` has a line `.env`.
- Your server reads the file:

  | Your server runs on | What to do |
  | --- | --- |
  | Bun | Nothing. Bun reads `.env` by itself |
  | Node, with `auwla dev` | Add the line `process.loadEnvFile();` to `vite.config.ts`, below the imports |
  | Node, the built server | `node --env-file=.env dist/server.js` |
  | A hosting service | Add `PUSH_PRIVATE_KEY` to its settings, often called "environment variables" or "secrets" |
  | Cloudflare | `.dev.vars` in place of `.env`: [Cloudflare](../targets/cloudflare.md) |

> **Keep this pair.** Phones subscribe to one public key. If you change it, every phone has to subscribe again before you can reach it.

---

## Step 2: ask the person, and get the phone's address

These four functions are all your pages need:

```ts
// src/news.ts
import { forgetPhone, savePhone } from '#server-functions/push';
import { PUSH_PUBLIC_KEY } from './push-key';

/** Whether this phone or browser can get news while the app is closed. */
export function canGetNews() {
  return 'pushManager' in window;
}

/** Ask the person, get this phone's address, and give it to our server. Call it from a press. */
export async function turnOnNews() {
  const subscription = await window.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: PUSH_PUBLIC_KEY,
  });
  await savePhone(subscription.toJSON());
}

/** Give our server the address again, since it can change. Call it as the app starts. */
export async function renewNews() {
  if (!canGetNews()) return false;
  const subscription = await window.pushManager.getSubscription();
  if (subscription === null) return false;
  await savePhone(subscription.toJSON());
  return true;
}

/** End it, on the phone and on our server. Call it when the person turns it off or signs out. */
export async function turnOffNews() {
  if (!canGetNews()) return;
  const subscription = await window.pushManager.getSubscription();
  if (subscription === null) return;
  await forgetPhone(subscription.endpoint);
  await subscription.unsubscribe();
}
```

Piece by piece:

- `window.pushManager` is the web's own name for push, so what you read about it elsewhere applies too.
- `subscribe()` asks the person whether your app may show notifications, if they were not asked before. Then it gets the address. If they say no, it fails with an error whose `name` is `NotAllowedError`.
- `userVisibleOnly: true` is a promise: every message shows the person something. The web requires it.
- `applicationServerKey` is your public key from step 1.
- `getSubscription()` gives what the phone already has, or `null`. It never asks the person anything.
- `subscription.toJSON()` is plain data: the address (`endpoint`) and the phone's two keys. Your server needs **all of it**.

You add no permission anywhere. The build sees `pushManager` in your code and puts in what Android needs.

---

## Step 3: save the address on your server

One person can have several phones, so save each address on its own, with whose it is.

This service keeps them, and sends to them. `sendPush` comes from `@auwla/server/push`:

```ts
// server/services/phones.ts
import { sendPush, type PushMessage, type PushTarget } from '@auwla/server/push';
import { PUSH_PUBLIC_KEY } from '../../src/push-key';
import { define } from '../define';

/** One phone or browser that wants news, and whose it is. */
interface Phone {
  userId: string;
  subscription: PushTarget;
}

export const phones = define.service('phones', () => {
  // By address, so a phone that is saved again is still one phone.
  const saved = new Map<string, Phone>();

  async function send(address: string, { subscription }: Phone, message: PushMessage) {
    try {
      const outcome = await sendPush(subscription, message, {
        keys: { publicKey: PUSH_PUBLIC_KEY, privateKey: process.env.PUSH_PRIVATE_KEY },
        contact: 'mailto:help@example.com',
      });
      if (outcome === 'gone') {
        saved.delete(address);
      }
    } catch (error) {
      // One phone's trouble must not keep the message from the others.
      console.error(error);
    }
  }

  return {
    save(userId: string, subscription: PushTarget) {
      if (subscription.endpoint) {
        saved.set(subscription.endpoint, { userId, subscription });
      }
    },

    forget(address: string) {
      saved.delete(address);
    },

    /** Show `message` on every phone of this person. */
    async tell(userId: string, message: PushMessage) {
      const theirs = [...saved].filter(([, phone]) => phone.userId === userId);
      await Promise.all(theirs.map(([address, phone]) => send(address, phone, message)));
    },
  };
});
```

- **`'sent'` or `'gone'`:** `sendPush` gives one of these. `'gone'` means that nobody is there any more, for example because the app was removed. Delete that address, or your list fills with dead ones.
- **`contact`** is an address where Google or Apple can reach you if your server misbehaves. Use a real one: `mailto:` and an email address, or a page that begins with `https:`.

> The `Map` keeps this example short, and it is empty again when your server restarts. In a real app, use your database: a table with the address as its key, and columns for the user and for the subscription as JSON.

Your pages reach the service through two [server functions](../server-functions.md):

```ts
// server/functions/push.ts
import { error } from '@auwla/server';
import type { PushTarget } from '@auwla/server/push';
import { define } from '../define';

export const savePhone = define.function({
  async post({ services, state }, subscription: PushTarget) {
    if (!state.user) return error({ message: 'Sign in first' }, { status: 401 });
    services.phones.save(state.user.id, subscription);
  },
});

export const forgetPhone = define.function({
  async post({ services }, address: string) {
    services.phones.forget(address);
  },
});
```

`state.user` is who is signed in. [Signing in](../server-auth.md) shows where it comes from. Take the user from there, and **never from the page**: otherwise anyone could subscribe to someone else's news.

---

## Step 4: send a message

Send from any server function, after the thing that happened:

```ts
// server/functions/alerts.ts
import { after } from '@auwla/server';
import { define } from '../define';

export const raiseAlert = define.function({
  async post({ services }, friendId: string) {
    after(() => services.phones.tell(friendId, {
      title: 'Ama needs you',
      body: 'She pressed the button at 18:42.',
      navigate: '/alert/7',
      tag: 'alert-7',
    }));
  },
});
```

- **`navigate`** is the page that a press opens. The phone's back button then leads to your first page.
- **`after`** sends the message once Ama's phone has its answer, so she doesn't wait for Google. See [work after the response](../server-functions.md#work-after-the-response).

---

## Step 5: a button to turn it on and off

Ask when the person has just done something that explains why, and say what they will get. After two refusals, Android doesn't show the question again.

```auwla
// src/NewsSwitch.auwla
import { canGetNews, renewNews, turnOffNews, turnOnNews } from './news';

export function NewsSwitch() {
  let canHave = false;
  let isOn = false;
  let problem = '';

  $effect(() => {
    canHave = canGetNews();
    void renewNews().then((on) => {
      isOn = on;
    });
  });

  async function turnOn() {
    problem = '';
    try {
      await turnOnNews();
      isOn = true;
    } catch (error) {
      problem = (error as Error).name === 'NotAllowedError'
        ? 'You said no to notifications. You can allow them in your phone\'s settings.'
        : 'That did not work. Are you online?';
    }
  }

  async function turnOff() {
    await turnOffNews();
    isOn = false;
  }

  return (
    <section>
      if (!canHave) {
        <p>"This device can't show news while the app is closed."</p>
      } else if (isOn) {
        <button type="button" @click=turnOff>"Stop telling me"</button>
      } else {
        <button type="button" @click=turnOn>"Tell me when someone needs me"</button>
      }
      if (problem !== '') {
        <p role="alert">problem</p>
      }
    </section>
  );
}
```

**`renewNews()` must run each time your app starts**, for someone who is signed in. Google may give the phone another address at any time, and your app learns of it at its next start. If the button is on a settings page, call `renewNews()` from your first page or layout too:

```tsx
$effect(() => {
  void renewNews();
});
```

**Call `turnOffNews()` before you sign someone out.** Otherwise the next person on that phone gets the last one's messages.

---

## Try it

1. Start your app on a phone: `npx auwla android`. An emulator works too, if its image has the **Google Play** sign.
2. Press your button, and allow notifications.
3. Go to the phone's home screen, and swipe your app away from the list of recent apps.
4. Do the thing that sends the message, from your PC's browser or another phone.
5. The notification appears within a few seconds. Press it: your app opens at the page in `navigate`.

`npx auwla android` stops your server when you close it. For a longer test, run your server elsewhere and pass its address with `--server`.

---

## What a message can say

```ts
await sendPush(subscription, {
  title: 'Ama needs you',
  body: 'She pressed the button at 18:42.',
  navigate: '/alert/7',
  tag: 'alert-7',
  renotify: true,
  actions: [
    { action: 'coming', title: 'I am coming', navigate: '/alert/7/coming' },
    { action: 'map', title: 'Show the map', navigate: '/alert/7/map' },
  ],
}, options);
```

| Field | What it does |
| --- | --- |
| `title` | The first line. **Required** |
| `navigate` | What a press opens. **Required.** A page of your app (`/alert/7`), or a page elsewhere (`https://…`), which opens in the phone's browser |
| `body` | The text below the title |
| `tag` | A name for this piece of news. A second message with the same `tag` replaces the first one, so ten messages from one chat take one place |
| `renotify` | With `tag`: buzz again when it replaces the last one. Left out, it replaces it quietly |
| `silent` | `true` shows it without a sound or a buzz |
| `actions` | Up to three buttons. Each has a `title` and a page to open (`navigate`). `action` is a short name for it, which browsers want |
| `timestamp` | When it happened, in milliseconds (`Date.now()`), if that was not just now |
| `icon`, `image`, `badge` | Pictures, in browsers. A phone shows your app's own icon |
| `data` | Something for your own code, which nobody sees: `{ ring: true }`. Text, numbers, `true` and `false`, lists and objects. On Android [your own code can read it](#ring-in-place-of-a-notification) |

A message has room for about **3,900 letters** in all. Don't send the content itself, only what the person has to see. The page it opens loads the rest.

---

## Ring in place of a notification

A notification buzzes once. That is right for a chat, and too little when Ama may be in danger: the phone should ring like an alarm until someone looks, also when it is locked, silent and your app is closed.

On Android your app can do that. It takes two things: a mark on the message, and a small [plugin](./plugins.md), your own native code, that looks for the mark.

### 1. Mark the message

`data` is yours to fill. The person never sees it:

```ts
await services.phones.tell(friendId, {
  title: 'Ama needs you',
  body: 'She pressed the button at 18:42.',
  navigate: '/alert/7',
  data: { ring: true },
});
```

### 2. The page's side of the plugin

This is what your pages use, to stop the ringing:

```ts
// src/plugins/bell/index.ts
import { hostPlugin } from '@auwla/universal/plugin';

const bell = hostPlugin<{
  stop(): void;
}>('bell');

/** Whether this device can ring for an alert. */
export const canRing = bell.isHere;

/** Stops the ringing. */
export function stopRinging(): Promise<void> {
  return bell.call('stop');
}
```

### 3. The phone's side

`onPush` runs for each message, before anything is shown. It answers one question: did you show this message yourself? With `true`, your app shows no notification of its own. With `false`, it shows the usual one.

```java
// src/plugins/bell/android/Bell.java
package plugins.bell;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.RingtoneManager;

import dev.auwla.plugin.AppPage;
import dev.auwla.plugin.FromPage;
import dev.auwla.plugin.Plugin;

import org.json.JSONObject;

public final class Bell extends Plugin {

    private static final int ALERT = 1;

    /** A message came from your server. The app may be closed. */
    @Override
    public boolean onPush(Context context, JSONObject message) {
        JSONObject data = message.optJSONObject("data");
        if (data == null || !data.optBoolean("ring")) {
            return false;
        }

        NotificationManager phone = context.getSystemService(NotificationManager.class);
        phone.createNotificationChannel(alarms());

        String page = message.optString("navigate");
        PendingIntent press = PendingIntent.getActivity(context, ALERT, AppPage.at(context, page),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification alert = new Notification.Builder(context, "alarms")
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentTitle(message.optString("title"))
                .setContentText(message.optString("body"))
                .setCategory(Notification.CATEGORY_ALARM)
                .setContentIntent(press)
                .setAutoCancel(true)
                .build();
        alert.flags |= Notification.FLAG_INSISTENT;
        phone.notify(ALERT, alert);
        return true;
    }

    /** `bell.call('stop')` in index.ts. */
    @FromPage
    public void stop() {
        activity().getSystemService(NotificationManager.class).cancel(ALERT);
    }

    /** Rings with the phone's alarm sound, at the alarm's volume. */
    private static NotificationChannel alarms() {
        NotificationChannel channel = new NotificationChannel("alarms", "Alarms", NotificationManager.IMPORTANCE_HIGH);
        channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
        channel.enableVibration(true);
        return channel;
    }
}
```

What the less obvious lines do:

- **`message`** holds what you gave `sendPush`: `title`, `body`, `navigate`, `data` and the rest. `optString` and `optJSONObject` read a field, and give nothing instead of an error when it is missing.
- **`USAGE_ALARM`** plays the sound at the volume of the alarm clock. So it is heard with the ringtone turned down.
- **`FLAG_INSISTENT`** repeats the sound until the person presses or removes the notification, or your page calls `stopRinging()`.
- **The channel** is what Android calls a kind of notification. Its sound is fixed the first time your app runs this code. To change it later, give the channel another name, such as `"alarms-2"`.

### 4. Use it in a page

The plugin goes into your app because a page uses it. So give the page that `navigate` opens a way to stop the ringing:

```tsx
// src/StopRinging.auwla
import { canRing, stopRinging } from './plugins/bell';

export function StopRinging() {
  if (!canRing) return null;
  return <button type="button" @click=stopRinging>"I have seen it"</button>;
}
```

### What you can count on

- **A mistake never loses an alert.** If `onPush` fails, or takes longer than **5 seconds**, your app shows the usual notification. `adb logcat -s Auwla` says why.
- **Your key stays with Auwla.** The plugin gets the opened message, and never the keys that open it.
- **Everyone else is unaffected.** An app without `onPush` works as before, and so does a message without your mark.

And what to know as you write one:

- **There is no page and no screen**, even while your app is open. Android runs this code by itself, in a new `Bell` made for the one message. Use the `context` you are given. `activity()`, `emit()` and `ask()` fail here.
- **Start what takes longer, and return.** Loading a picture or playing a sound of your own belongs in an Android *service*, a part of an app that runs without a screen.
- **Return `true` only once it is shown.** After `true` your app shows nothing.
- **A message can come twice**, if Google never heard that the first one arrived. With the same number in `notify`, as above, the second replaces the first.
- **The person can still turn it off.** They must have allowed notifications, and each channel has a switch in the phone's settings.

### On an iPhone and in a browser

Neither lets your code take a message's place:

| | What happens with the same message |
| --- | --- |
| **Safari**, on an iPhone and a Mac | The usual notification. `data` travels with it, and its press opens the page in `navigate` |
| **An iPhone app** | Push isn't in Auwla's iPhone app yet. Apple shows a notification itself and runs none of your app's code in its place. Sound on a silenced iPhone (a "critical alert") needs Apple's written permission for your app |

So an alert that matters needs a second way too, such as a call or a text message.

---

## When it is delivered

The third argument of `sendPush` also says how a message travels:

```ts
await sendPush(subscription, message, {
  keys,
  contact: 'mailto:help@example.com',
  ttl: 60 * 60,
  urgency: 'high',
  topic: 'alert7',
});
```

| Option | What it does | If you leave it out |
| --- | --- | --- |
| `ttl` | For how many **seconds** the message is still worth showing. A phone that is off longer never gets it. `0` means now or never | four weeks |
| `urgency` | `'high'` wakes a sleeping phone. `'normal'`, `'low'` and `'very-low'` may wait until it wakes up by itself, which saves its battery | `'high'` |
| `topic` | While a phone is off, only the last message with the same topic waits for it. At most 32 letters and digits | all of them wait |
| `signal` | An `AbortSignal`, to give up when sending takes too long | no limit of its own |

Choose `ttl` with care. "Your taxi is here" is wrong an hour later, so give it a few minutes.

**What you can count on:** a message usually arrives within a few seconds, also with the app closed, the screen off, and after the phone was restarted.

**What you can't:**

- `'sent'` means that Google or Apple **took** the message. Nobody tells you whether the person saw it.
- A phone that is off or has no signal gets it later, within `ttl`.
- After someone presses **Force stop** in Android's settings, the app gets nothing until they open it again. Swiping it away from the recent apps is fine.
- Some makers' battery savers hold back apps that are seldom used.

So when it matters, don't stop at one push. Show the news in the app as well, and use a second way, such as a text message, if nobody answers.

---

## Where it works

| | |
| --- | --- |
| **Android app** | Yes, on phones with Google Play. On one without, such as a newer Huawei, `subscribe()` fails with `NotSupportedError` |
| **Safari** | Yes: version 18.5 and later on a Mac, and iOS 18.4 and later for a site that was added to the Home Screen |
| **Other browsers** | Not in this form yet. `'pushManager' in window` is `false`, so the button above says so |
| **Desktop app** | No. `'pushManager' in window` is `false` |

---

## Mistakes to avoid

**Asking as the app opens.** Nobody knows yet why they should say yes, and you get only two tries.

```tsx
// Not like this
$effect(() => {
  void turnOnNews();
});

// Like this
<button type="button" @click=turnOn>"Tell me when someone needs me"</button>
```

**Saving only the address.** The phone's keys are needed to lock the message.

```ts
// Not like this
await savePhone(subscription.endpoint);

// Like this
await savePhone(subscription.toJSON());
```

**Making keys as the server starts.** Every restart then has a new pair, and no phone takes its messages any more.

```ts
// Not like this
const keys = await createPushKeys();

// Like this
const keys = { publicKey: PUSH_PUBLIC_KEY, privateKey: process.env.PUSH_PRIVATE_KEY };
```

---

## When something goes wrong

| What you see | Why, and what to do |
| --- | --- |
| `sendPush was given no private key` | Your server didn't read `PUSH_PRIVATE_KEY`. See the table in [step 1](#step-1-make-your-keys) |
| `answered 403 … do not correspond to the credentials used` | The phone subscribed with another public key. Are both keys from the same `push-keys`? If you changed them, call `turnOffNews()` and `turnOnNews()` on the phone |
| `answered 429` | Too many messages to one phone. Send fewer, for example one with a `tag` in place of ten |
| `this subscription has no keys` | Only the `endpoint` was saved. Save all of `subscription.toJSON()` |
| `this push message has … bytes` | It is too long. Send less, and load the rest in the page |
| `NotAllowedError` from `subscribe()` | The person said no. After two refusals only the phone's settings can change it: [`openSettings()`](./device-apis.md#permissions--opening-os-settings-auwlauniversalpermissions) |
| `InvalidStateError` from `subscribe()` | This phone is subscribed with another key. Call `unsubscribe()` first |
| `AbortError` from `subscribe()` | Google gave no address. Is the phone online? |
| `sendPush` says `'sent'`, and nothing appears | Did someone force-stop the app, or turn its notifications off in Android's settings? Is "Do not disturb" on? `adb logcat -s Auwla` says why a message was not shown |

A failed `sendPush` throws a `PushError`. Its `status` is the number that Google or Apple answered with.
