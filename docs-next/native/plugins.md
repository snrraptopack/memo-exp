# Your Own Native Code (Plugins)

**You should rarely need this page.** In Auwla the device is plain JavaScript: `navigator.geolocation`, `navigator.share()`, `new Notification()`. You write no Java for those, and [the list](./device-apis.md) keeps growing.

A **plugin** is for the rest: something that Auwla has no API for, such as a company's own card reader and the Android library that comes with it. You write the native code once, in one folder, and the rest of your app sees a plain function.

This page starts from nothing. You need no Android experience: every Java line in the first plugin is explained, and each example is complete, so you can copy it into your app and run it.

**On this page**

1. [Do you need a plugin?](#do-you-need-a-plugin)
2. [How a plugin works](#how-a-plugin-works)
3. [Your first plugin: a torch](#your-first-plugin-a-torch)
4. [Names that must match](#names-that-must-match)
5. [Calling native code](#calling-native-code)
6. [Hearing from native code](#hearing-from-native-code)
7. [Permissions](#permissions)
8. [Opening another app and getting its answer](#opening-another-app-and-getting-its-answer)
9. [Threads: what runs where](#threads-what-runs-where)
10. [Writing it in Kotlin](#writing-it-in-kotlin)
11. [Android libraries, images and more files](#android-libraries-images-and-more-files)
12. [The desktop](#the-desktop)
13. [The browser](#the-browser)
14. [Plugins from npm](#plugins-from-npm)
15. [Working on a plugin](#working-on-a-plugin)
16. [When something goes wrong](#when-something-goes-wrong)
17. [Reference](#reference)
18. [What plugins can't do yet](#what-plugins-cant-do-yet)

---

## Do you need a plugin?

Usually not. Look in this order:

1. **Is it on [Device & Native APIs](./device-apis.md)?** Sharing, the clipboard, photos, location, notifications, [news from your server](./push.md) while the app is closed, choosing a contact, keeping the screen on, the battery, vibration and unlocking with a fingerprint already work.
2. **Can an npm package written in JavaScript do it?** Most run as they are: charts, dates, QR codes and [three.js](./ui-and-styling.md#webgl-and-threejs) need no native code. One that needs a `Worker`, such as MapLibre, does not work in a native app yet. See [Web APIs & npm packages](./web-apis-and-packages.md).
3. **Does it need the device itself, or a library that exists only for Android?** Then write a plugin.

---

## How a plugin works

A plugin is one folder in your app, with two sides:

```text
src/plugins/torch/
  index.ts               the page's side, in TypeScript
  android/
    Torch.java           the phone's side, in Java (or Kotlin)
```

- **The page's side** is an ordinary module. Your components import functions from it, such as `setTorch(true)`, and never see that native code is behind them.
- **The phone's side** is a class: a named group of functions. A function in a class is called a **method**. Android's own features are Java classes too, so this is where you can use them.

The two sides can't share variables. They send each other messages:

```text
 your component           index.ts                       Torch.java
 setTorch(true)  ───►  torch.call('set', true)  ───►  set(true)        a call
                 ◄───  the promise is done      ◄───  it returned      its answer

 on = now        ◄───  torch.on('change', …)    ◄───  emit("change")   an event
```

A **call** goes from the page to the phone and has one answer. An **event** comes from the phone whenever something happens.

There is nothing to register. When your app uses the plugin, `npx auwla android` finds the folder and builds it into the app. A plugin that nothing uses is left out.

---

## Your first plugin: a torch

We will make a button that switches the phone's light on and off. A torch is a good first one: it is small, and you can see whether it works.

### 1. The page's side

Create `src/plugins/torch/index.ts`:

```ts
// src/plugins/torch/index.ts
import { hostPlugin } from '@auwla/universal/plugin';

const torch = hostPlugin<{
  set(on: boolean): void;
}>('torch');

/** Whether this device has a torch. */
export const hasTorch = torch.isHere;

export function setTorch(on: boolean): Promise<void> {
  return torch.call('set', on);
}
```

Piece by piece:

- `hostPlugin('torch')` gives you the native side of the plugin called `torch`. "Host" means the app that your pages run in.
- Between `<` and `>` you list the methods of the native class, with what each takes and returns. TypeScript then checks every `torch.call(…)`. Write what the method itself returns (`void`, `number`), not a promise.
- `torch.isHere` is `true` when this device can do it. In a browser it is `false`.
- `torch.call('set', on)` runs the method `set` with the value `on`. A call always gives a promise, since the answer comes from outside the page.
- `hasTorch` and `setTorch` are what the rest of your app uses. Export small functions like these, and keep `torch` itself in this file.

### 2. The phone's side

Create `src/plugins/torch/android/Torch.java`:

```java
// src/plugins/torch/android/Torch.java
package plugins.torch;

import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;

import dev.auwla.plugin.FromPage;
import dev.auwla.plugin.Plugin;

public final class Torch extends Plugin {

    /** `torch.isHere` in index.ts. */
    @Override
    public boolean isHere() throws CameraAccessException {
        return cameraWithLight() != null;
    }

    /** `torch.call('set', on)` in index.ts. */
    @FromPage
    public void set(boolean on) throws CameraAccessException {
        cameras().setTorchMode(cameraWithLight(), on);
    }

    private CameraManager cameras() {
        return activity().getSystemService(CameraManager.class);
    }

    private String cameraWithLight() throws CameraAccessException {
        for (String camera : cameras().getCameraIdList()) {
            Boolean hasLight = cameras().getCameraCharacteristics(camera).get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
            if (Boolean.TRUE.equals(hasLight)) {
                return camera;
            }
        }
        return null;
    }
}
```

If you have never read Java, this is all you need for now:

| In the file | What it means |
| --- | --- |
| `package plugins.torch;` | The address of this class. It is always `plugins.` and the plugin's name. A phone has thousands of classes, and the address tells them apart |
| `import android.hardware.camera2.CameraManager;` | Like an `import` in TypeScript. Names that begin with `android.` are part of Android, so there is nothing to install |
| `import dev.auwla.plugin.Plugin;` | What Auwla gives to plugins. The build adds it for you |
| `public final class Torch extends Plugin` | A class called `Torch`, which has everything `Plugin` has. That is where `activity()` comes from |
| `@FromPage` | Your pages may call this method. **They can't call one without it**, so your other methods stay private |
| `public void set(boolean on)` | A method called `set`. It takes `true` or `false`, and gives back nothing (`void`). In Java the type stands before the name |
| `@Override` | This replaces a method that `Plugin` already has. Without your own `isHere()`, the answer is `true` |
| `throws CameraAccessException` | This may fail with that error. Java wants you to say so. You don't have to catch it: Auwla passes it to the page |
| `activity()` | Your app's screen. Android calls a screen an *activity*, and most of its features are reached through it |
| `getSystemService(CameraManager.class)` | How you ask Android for one of its services, here the one for the cameras |

A phone has several cameras, and only some have a light. `cameraWithLight()` finds the first that does. It gives `null` when there is none, and then `isHere()` is `false`.

### 3. Use it

```tsx
// src/Light.auwla
import { hasTorch, setTorch } from './plugins/torch';

export function Light() {
  let on = false;

  async function toggle() {
    await setTorch(!on);
    on = !on;
  }

  return (
    <section>
      if (hasTorch) {
        <button type="button" @click=toggle>on ? 'Turn off' : 'Turn on'</button>
      } else {
        <p>"This device has no torch."</p>
      }
    </section>
  );
}
```

Always look at `isHere` first (here through `hasTorch`). The same component also runs in a browser, on a PC, and on phones without a light.

### 4. Run it

Connect your phone ([how to set one up](./running-and-publishing.md)) and run:

```bash
npx auwla android
```

The terminal names the plugin and the folder it came from:

```text
Plugins in the app: torch (src/plugins/torch)
```

Open the app and press the button: the light comes on. An emulator often has no torch, and then you see "This device has no torch."

If you open the same page in your browser with `npx auwla dev`, you see that sentence too. That is right: a browser has no Java side.

---

## Names that must match

The build finds the native code by the plugin's name, so the same name appears in four places. For a plugin called `card-reader`:

| Where | Written as |
| --- | --- |
| In `index.ts` | `hostPlugin('card-reader')` |
| The file | `android/CardReader.java` |
| The class in it | `public final class CardReader extends Plugin` |
| Its first line of code | `package plugins.card_reader;` |

- A name has small letters and digits, with dashes between words. It can't be one of Java's own words, such as `switch` or `new`.
- The file and the class have the same name with a capital for each word, and no dashes.
- In the `package` line a dash becomes `_`, as Java allows no dash there.
- The folder's own name is free, but giving it the plugin's name makes it easy to find.
- The `android` folder stands beside the file that calls `hostPlugin`.
- Two plugins in one app can't have the same name. The build stops and tells you where both are.

Write the name out where you call `hostPlugin`. The build reads it from your code without running it:

```ts
// Not like this
const name = 'torch';
const torch = hostPlugin(name);

// Like this
const torch = hostPlugin('torch');
```

---

## Calling native code

### What you can send and get back

Only plain data crosses between the two sides:

| In TypeScript | In Java | In Kotlin |
| --- | --- | --- |
| `string` | `String` | `String` |
| `number`, a whole one | `int`, or `long` for very large ones | `Int`, `Long` |
| `number`, any | `double` | `Double` |
| `boolean` | `boolean` | `Boolean` |
| `null` or `undefined` | `null` | `null` |
| a list: `string[]` | `List<String>` | `List<String>` |
| an object: `{ name: string }` | `Map<String, Object>` | `Map<String, Any?>` |

Some details that save time:

- **Numbers inside a list or an object arrive as `double`**, whole or not. Write `((Number) map.get("age")).intValue()` when you need an `int`.
- `int`, `double` and `boolean` can never be `null` in Java. If a value may be left out, use `Integer`, `Double` or `Boolean`, which can.
- A whole number is checked: sending `1.5` to an `int` is an error, and is not rounded.
- **Dates, `Map`, `Set`, files and your own classes don't cross.** Send a date as a number (`date.getTime()`), and a small picture as a base64 text.

What can't cross is refused with an error that says which value it was. Nothing is dropped silently.

### Give an answer

Return it. A method that returns an object fills a `Map`:

```java
@FromPage
public Map<String, Object> phone() {
    Map<String, Object> about = new HashMap<>();
    about.put("maker", android.os.Build.MANUFACTURER);
    about.put("model", android.os.Build.MODEL);
    return about;
}
```

In `index.ts`:

```ts
const about = hostPlugin<{
  phone(): { maker: string; model: string };
}>('about');

const { maker, model } = await about.call('phone');
```

### Give the answer later

Sometimes the answer is not ready when the method ends: the person has to say yes first, or a library calls you back. Then take an `Answer` as the **last** parameter, and use it when you know:

```java
@FromPage
public void connect(String address, Answer answer) {
    reader.connect(address, new Reader.Callback() {
        @Override
        public void onConnected(String serial) {
            answer.ok(serial);
        }

        @Override
        public void onFailed(String why) {
            answer.fail("NetworkError", why);
        }
    });
}
```

(`reader` stands for a library's own class here. The [contacts plugin](#permissions) below is a complete example with `Answer`.)

- The page doesn't see the `Answer`. It calls `reader.call('connect', address)` and waits.
- `answer.ok(value)` ends the call with a value, and `answer.ok()` without one.
- `answer.fail(name, message)` ends it with an error.
- Only the first `ok` or `fail` counts.
- You may call them from any thread.
- **End every path with one of them.** If you forget, the page waits forever.

### When a call fails

A call that fails rejects its promise, so use `try` and `catch`:

```ts
try {
  await setTorch(true);
} catch (error) {
  // error.name is 'OperationError', error.message is what Android said
}
```

`error.name` tells you what kind it is. They are the names a browser uses:

| `error.name` | When |
| --- | --- |
| `OperationError` | Your native code threw an error. The message is that error's own |
| `NotAllowedError` | Android refused because the app lacks a permission (a `SecurityException` in Java) |
| `NotSupportedError` | The plugin is not on this device (`isHere` is `false`), or it has no such method marked `@FromPage` |
| `TypeError` | A value was of the wrong type, or there were too many. The message says which |
| `DataCloneError` | The native side answered with something that can't cross |
| any other | The name you gave to `answer.fail(name, message)` |

An error in a plugin ends that call. It doesn't close the app. On Android the full error is also written to the phone's log ([how to read it](#working-on-a-plugin)).

---

## Hearing from native code

Our torch button has a fault: someone can switch the torch off from the phone's own menu, and the button won't know. The phone has to tell the page.

On the phone's side, call `emit` with a name you choose and a value. Add this to `Torch.java`:

```java
private final CameraManager.TorchCallback watching = new CameraManager.TorchCallback() {
    @Override
    public void onTorchModeChanged(String camera, boolean on) {
        emit("change", on);
    }
};

/** The first `torch.on('change', …)` in the page. */
@Override
public void onListening(String event) {
    cameras().registerTorchCallback(watching, new Handler(Looper.getMainLooper()));
}

/** The page has stopped the last one. */
@Override
public void onStoppedListening(String event) {
    cameras().unregisterTorchCallback(watching);
}
```

with these two lines among the imports:

```java
import android.os.Handler;
import android.os.Looper;
```

- `watching` is an object that Android calls each time a torch goes on or off, and once at the start, so the page knows how it is now.
- `onListening` runs when the page's **first** listener for an event comes, and `onStoppedListening` when the **last** has gone. Start and stop the work there. A plugin that nobody listens to then costs no battery.
- `new Handler(Looper.getMainLooper())` tells Android on which thread to call `watching`. This is the usual one.
- `event` is the name, here `"change"`. Look at it if your plugin has more than one.

In `index.ts`:

```ts
/** Runs `changed` when the torch goes on or off, also from the phone's own menu. */
export function onTorch(changed: (on: boolean) => void): () => void {
  return torch.on('change', changed);
}
```

`torch.on` gives back a function that stops listening. That is what an effect wants, so the component stops by itself when it goes away:

```tsx
// src/Light.auwla
import { hasTorch, onTorch, setTorch } from './plugins/torch';

export function Light() {
  let on = false;

  $effect(() => onTorch((now) => {
    on = now;
  }));

  return (
    <section>
      if (hasTorch) {
        <button type="button" @click={setTorch(!on)}>on ? 'Turn off' : 'Turn on'</button>
      } else {
        <p>"This device has no torch."</p>
      }
    </section>
  );
}
```

The button no longer sets `on` itself. It asks for the torch, and the event says what happened. So it is right whoever switched the light.

Where the plugin isn't there, as in a browser, `on` does nothing and gives a function that does nothing. You need no check.

### When the person leaves the app

Three more methods tell your plugin about the app itself. Override the ones you need:

| Method | When |
| --- | --- |
| `onPause()` | The person went to another app or locked the phone. Let go of what others may want, such as the camera |
| `onResume()` | They came back |
| `onDestroy()` | The app was closed |

### When the app is closed

Your plugin's class exists only while the app is open. Android can also start a part of your app without its page, such as a service of a push library or an alarm. Know this before you build on one:

- **It can't reach the page or your plugin's class**, as neither is there. It does its work alone, such as showing a notification, and saves what the page should know later, for example in Android's `SharedPreferences`.
- **An event with no listener is lost.** `emit` keeps nothing for later. So give the page a method that returns what was saved, and call it as the app opens.
- **A message from your server needs no part of its own.** Give your plugin's class an `onPush` method: Auwla opens each message and asks it before a notification is shown. [Ring in place of a notification](./push.md#ring-in-place-of-a-notification) is a whole example.
- **It can open the app at a page.** `AppPage.at(context, "/alert/7")` is an intent that does so, whether the app is open or closed. The phone's back button leads from there to your first page.

This shows a notification that opens a page when it is pressed. A service can call it while the app is closed, as a service is a `Context` too:

```java
// src/plugins/alarm/android/Alarm.java
package plugins.alarm;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;

import dev.auwla.plugin.AppPage;
import dev.auwla.plugin.FromPage;
import dev.auwla.plugin.Plugin;

public final class Alarm extends Plugin {

    /** `alarm.call('show', title, path)` in index.ts. */
    @FromPage
    public void show(String title, String path) {
        show(activity(), title, path);
    }

    static void show(Context context, String title, String path) {
        NotificationManager phone = context.getSystemService(NotificationManager.class);
        phone.createNotificationChannel(new NotificationChannel("alarms", "Alarms", NotificationManager.IMPORTANCE_HIGH));

        PendingIntent press = PendingIntent.getActivity(context, path.hashCode(), AppPage.at(context, path),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        phone.notify(path.hashCode(), new Notification.Builder(context, "alarms")
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentTitle(title)
                .setContentIntent(press)
                .setAutoCancel(true)
                .build());
    }
}
```

- A **channel** is a kind of notification that the person can turn off by itself in the phone's settings. Android wants every notification to have one, with a name people understand.
- A `PendingIntent` is an intent that Android keeps, and uses once the notification is pressed. `path.hashCode()` is a number for it, so that two pages have two notifications.
- The person must have allowed notifications: call `Notification.requestPermission()` in your page first. (For a notification while the app runs you need none of this: `new Notification()` [has it all](./device-apis.md#notifications).)

---

## Permissions

Android protects some things. Before an app reads contacts or records sound, the person must allow it. The torch above needed no permission, so there was nothing to do.

There are two kinds, and **you write no XML for either**:

| Kind | Examples | What you do |
| --- | --- | --- |
| Everyday | using the internet, vibrating, NFC | Nothing. Name it in your code if you need to, and it goes in |
| Sensitive: people are asked, or a store wants to know why | contacts, camera, microphone, calendar, SMS | Name it in your code, and add **one line** to `native.config.ts` |

### A whole example: contacts

**1. The page's side.** `src/plugins/contacts/index.ts`:

```ts
// src/plugins/contacts/index.ts
import { hostPlugin } from '@auwla/universal/plugin';

export interface Contact {
  readonly name: string;
  readonly number: string;
}

const contacts = hostPlugin<{
  all(): Contact[];
}>('contacts');

/** Whether this device has contacts the app can read. */
export const hasContacts = contacts.isHere;

/** Everyone with a phone number. Asks the person for permission the first time. */
export function allContacts(): Promise<Contact[]> {
  return contacts.call('all');
}
```

**2. The phone's side.** `src/plugins/contacts/android/Contacts.java`:

```java
// src/plugins/contacts/android/Contacts.java
package plugins.contacts;

import android.Manifest;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract.CommonDataKinds.Phone;

import dev.auwla.plugin.Answer;
import dev.auwla.plugin.FromPage;
import dev.auwla.plugin.Plugin;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class Contacts extends Plugin {

    /** `contacts.call('all')` in index.ts. */
    @FromPage
    public void all(Answer answer) {
        ask(Manifest.permission.READ_CONTACTS, () -> {
            if (allows(Manifest.permission.READ_CONTACTS)) {
                answer.ok(contactsAt(Phone.CONTENT_URI));
            } else {
                answer.fail("NotAllowedError", "The person did not allow the contacts.");
            }
        });
    }

    private List<Map<String, Object>> contactsAt(Uri address) {
        List<Map<String, Object>> found = new ArrayList<>();
        String[] columns = {Phone.DISPLAY_NAME, Phone.NUMBER};
        try (Cursor rows = activity().getContentResolver().query(address, columns, null, null, Phone.DISPLAY_NAME)) {
            while (rows != null && rows.moveToNext()) {
                Map<String, Object> contact = new HashMap<>();
                contact.put("name", rows.getString(0));
                contact.put("number", rows.getString(1));
                found.add(contact);
            }
        }
        return found;
    }
}
```

- `Manifest.permission.READ_CONTACTS` is Android's name for this permission. [Android's list](https://developer.android.com/reference/android/Manifest.permission) has them all.
- `ask(permission, then)` shows Android's question, then runs `then`. `() -> { … }` is Java's arrow function. Someone who has already allowed it is not asked again.
- **`then` runs whatever the person said**, so look with `allows(permission)`.
- The answer comes after a person has read a question. That is why the method takes an `Answer`.
- Android keeps contacts like a table. `query` asks for two columns, sorted by name, and a `Cursor` goes through the rows. The brackets after `try` close it when you are done.

**3. Allow it in your app.** Run `npx auwla android` now, and it stops:

```text
auwla: the plugin `contacts` (src/plugins/contacts) needs READ_CONTACTS, which people are asked for, or a store asks about.
Fix: If your app should have it, add this to native.config.ts: android: { permissions: ['READ_CONTACTS'] }
```

Do what it says:

```ts
// native.config.ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  android: {
    permissions: ['READ_CONTACTS'],
  },
});
```

That is all. The build found the permission in your Java, so it is in the app. Your line only says that you want it there. It is asked for because a package or a library can bring a permission too, and you should be the one who decides. For the same reason the build checks the finished app once more, with every library in it.

**4. Use it:**

```tsx
// src/People.auwla
import { allContacts, hasContacts, type Contact } from './plugins/contacts';

export function People() {
  let people: readonly Contact[] = [];
  let problem = '';

  async function load() {
    problem = '';
    try {
      people = await allContacts();
    } catch (error) {
      problem = (error as Error).name === 'NotAllowedError'
        ? 'You did not allow your contacts. You can still type a number.'
        : 'Your contacts could not be read.';
    }
  }

  return (
    <section>
      if (hasContacts) {
        <button type="button" @click=load>"Find my friends"</button>
      }
      if (problem !== '') {
        <p role="alert">problem</p>
      }
      <ul>
        for (const person of people) {
          <li key={person.number}>"{person.name}, {person.number}"</li>
        }
      </ul>
    </section>
  );
}
```

The question comes when the person presses "Find my friends", so they know why. Don't ask as the app opens: people say no to a question they don't understand.

### When the person says no

Android lets you ask again once. For that second time you can say why you want it, with the **plugin's name** in `reasons`:

```ts
// native.config.ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  android: {
    permissions: ['READ_CONTACTS'],
  },
  reasons: {
    contacts: 'To find which of your friends are already here.',
  },
});
```

| | What the person sees |
| --- | --- |
| The first time | Android's question |
| After one no | Your reason, and then Android's question |
| After a second no | Nothing. Android asks no more, and your call fails with `NotAllowedError` at once |

After that, only the phone's settings can change it. Offer to open them:

```tsx
import { canOpenSettings, openSettings } from '@auwla/universal/permissions';

if (canOpenSettings()) {
  <button type="button" @click={void openSettings()}>"Open settings"</button>
}
```

### Several at once

`ask` also takes a list. Look at each afterwards, as a person can allow one and refuse another:

```java
String[] both = {Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO};
ask(both, () -> {
    boolean canFilm = allows(Manifest.permission.CAMERA);
    boolean canRecord = allows(Manifest.permission.RECORD_AUDIO);
    // …
});
```

### If your code never names the permission

The build finds `Manifest.permission.READ_CONTACTS` and `"android.permission.READ_CONTACTS"` in your Java and Kotlin. If you use something protected and forget to name its permission, the build can't know. Android then refuses, and the page's error ends with the line to add:

```text
Fix: add this to native.config.ts: android: { permissions: ['READ_CONTACTS'] }
```

A permission you list there is always put in the app. Still call `ask` in your code, as Android gives a sensitive one to nobody who wasn't asked.

---

## Opening another app and getting its answer

Often another app can do the work, and then you need no permission. As an example, let someone choose **one** contact in the phone's own list. The person sees all their contacts, and your app gets only the one they tap. (In your app, `navigator.contacts.select()` [already does this](./device-apis.md#contacts). It is shown here because opening any other app goes the same way.)

Android calls such a request an **intent**. Add this method to `Contacts.java`, and `import android.content.Intent;` at the top:

```java
/** `contacts.call('pick')` in index.ts. */
@FromPage
public void pick(Answer answer) {
    Intent list = new Intent(Intent.ACTION_PICK, Phone.CONTENT_URI);
    startActivity(list, (done, data) -> {
        List<Map<String, Object>> chosen = done ? contactsAt(data.getData()) : new ArrayList<>();
        answer.ok(chosen.isEmpty() ? null : chosen.get(0));
    });
}
```

- `new Intent(Intent.ACTION_PICK, …)` says what you want done: pick a phone number.
- `startActivity(intent, then)` opens the app that can do it, and runs `then` when the person comes back.
- `done` is `false` when they went back without choosing, or when no app on the phone can do it.
- `data` is what the other app gave. It can be `null`. Here `data.getData()` is the address of the chosen contact, and the app may read that one.

In `index.ts`, add `pick(): Contact | null;` to the list of methods, and:

```ts
/** Opens the phone's own list, and gives the one the person chose. */
export function pickContact(): Promise<Contact | null> {
  return contacts.call('pick');
}
```

Without `all`, this plugin needs no permission and no line in `native.config.ts`.

---

## Threads: what runs where

A **thread** is a line of work that runs beside others. Your page runs on the phone's *screen thread*. If something slow ran there, scrolling and buttons would stop.

So **each plugin has a thread of its own**, and all its methods run there one after another. You can read a large file in a method and the page stays smooth. Two of your methods never run at the same moment either.

There are three things to know:

**`isHere()` is the exception.** It runs while your app opens, and the app waits for it. Only look at what the phone has. Read no file, ask no server, and never show a question. One that takes more than 5 ms is named in the phone's log.

**Some of Android works only on the screen thread**, mostly what changes the screen itself. Android then says something like `Only the original thread that created a view hierarchy can touch its views`. Put that part in `onScreenThread`:

```java
@FromPage
public void set(double level) {
    onScreenThread(() -> {
        WindowManager.LayoutParams window = activity().getWindow().getAttributes();
        window.screenBrightness = (float) level;
        activity().getWindow().setAttributes(window);
    });
}
```

This one makes the screen brighter while someone scans a code on it.

**Libraries may call you back on a thread of their own.** `emit` and `Answer` work from any thread, so usually you do nothing. If the callback also changes the fields of your class, go back to the plugin's thread first with `onPluginThread(() -> { … })`.

---

## Writing it in Kotlin

Kotlin is Android's newer language. Name the file `.kt` in place of `.java`. The rest stays the same, and the build sets Kotlin up when it sees the file. This is the first torch in Kotlin:

```kotlin
// src/plugins/torch/android/Torch.kt
package plugins.torch

import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import dev.auwla.plugin.FromPage
import dev.auwla.plugin.Plugin

class Torch : Plugin() {
    override fun isHere() = cameraWithLight() != null

    @FromPage
    fun set(on: Boolean) {
        cameras().setTorchMode(cameraWithLight()!!, on)
    }

    private fun cameras() = activity().getSystemService(CameraManager::class.java)

    private fun cameraWithLight() = cameras().cameraIdList.firstOrNull {
        cameras().getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
    }
}
```

`ask` and the others take a block in braces:

```kotlin
@FromPage
fun count(answer: Answer) {
    ask(Manifest.permission.READ_CONTACTS) {
        if (allows(Manifest.permission.READ_CONTACTS)) {
            answer.ok(countAll())
        } else {
            answer.fail("NotAllowedError", "The person did not allow the contacts.")
        }
    }
}
```

---

## Android libraries, images and more files

### A library

A library for Android has an address with three parts: `group:name:version`. Its instructions show it in a line such as `implementation("com.google.zxing:core:3.5.3")`. Put the address in `android/libraries.txt`, one on each line. `#` begins a comment:

```text
# makes QR codes
com.google.zxing:core:3.5.3
```

Then import its classes like any others:

```java
// src/plugins/qr-code/android/QrCode.java
package plugins.qr_code;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.WriterException;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;

import dev.auwla.plugin.FromPage;
import dev.auwla.plugin.Plugin;

import java.util.ArrayList;
import java.util.List;

public final class QrCode extends Plugin {

    /** The code for `text`: a text of `1` (dark) and `0` (light) for each row. */
    @FromPage
    public List<String> rows(String text) throws WriterException {
        BitMatrix code = new QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0);
        List<String> rows = new ArrayList<>();
        for (int y = 0; y < code.getHeight(); y++) {
            StringBuilder row = new StringBuilder();
            for (int x = 0; x < code.getWidth(); x++) {
                row.append(code.get(x, y) ? '1' : '0');
            }
            rows.add(row.toString());
        }
        return rows;
    }
}
```

(An npm package could make a QR code too. This one is here because it is short.)

The build downloads the library the first time. If a library's instructions tell you to edit `build.gradle`, you only need the address from them: Gradle is Android's build tool, and Auwla writes its files. A plugin can't have a Gradle file, because that is a program that would run on your PC.

### More classes and images

Everything in the `android` folder goes in:

```text
src/plugins/card-reader/
  index.ts
  android/
    CardReader.java        the plugin's class
    Protocol.java          another class of yours, also `package plugins.card_reader;`
    libraries.txt
    res/drawable/card.png  an image for native code: R.drawable.card
```

### A manifest, for rare things

You need no manifest for permissions. You need one only when Android has to know about a **part** of your app before it runs, such as a service that goes on playing music after the person leaves. Android's guide for that part then shows you a `<service>` or `<receiver>` tag. Put it in `android/AndroidManifest.xml`:

```xml
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application>
    <service android:name=".RadioService" android:exported="false" />
  </application>
</manifest>
```

`.RadioService` is your class `RadioService.java` beside it. Android puts this together with the app's own manifest.

---

## The desktop

Add a `desktop` folder with a TypeScript class. It runs in Node, beside your app's window, so everything in Node's own modules is there. This plugin says how much memory the PC has free:

```text
src/plugins/memory/
  index.ts
  desktop/Memory.ts
```

```ts
// src/plugins/memory/desktop/Memory.ts
import { freemem } from 'node:os';
import { Plugin } from '@auwla/universal/desktop';

export class Memory extends Plugin {
  /** What the page may call. */
  static override fromPage = ['free'];

  private timer: ReturnType<typeof setInterval> | undefined;

  /** `memory.call('free')` in index.ts. */
  free(): number {
    return Math.round(freemem() / 1024 / 1024);
  }

  /** The page's first listener has come. */
  override onListening() {
    this.timer = setInterval(() => this.emit('change', this.free()), 1000);
  }

  /** The page's last listener has gone. */
  override onStoppedListening() {
    clearInterval(this.timer);
  }

  override onDestroy() {
    clearInterval(this.timer);
  }
}
```

```ts
// src/plugins/memory/index.ts
import { hostPlugin } from '@auwla/universal/plugin';

const memory = hostPlugin<{
  free(): number;
}>('memory');

export const canReadMemory = memory.isHere;

/** How much memory the PC has free, in megabytes. */
export function freeMemory(): Promise<number> {
  return memory.call('free');
}

/** Runs `changed` every second with the free memory, in megabytes. */
export function onMemory(changed: (free: number) => void): () => void {
  return memory.on('change', changed);
}
```

It is the same idea as on the phone, with four differences:

- **`static override fromPage` lists what the page may call.** It does what `@FromPage` does in Java.
- For an answer that comes later, make the method `async`. There is no `Answer`.
- An error keeps its own name: `throw new DOMException('…', 'NotFoundError')` arrives as `NotFoundError`. A plain `Error` arrives as `OperationError`.
- It has no `onPause`, `onResume`, `ask` or `startActivity`. A PC asks for no permissions here.

Run it with `npx auwla desktop`.

**One plugin can have both folders.** `index.ts` stays the same, and each platform gets its own code. Where a platform has no folder, `isHere` is `false`: this plugin is not there on a phone.

---

## The browser

In a browser and on your server there is no native side. `isHere` is `false`, `on` does nothing, and `call` rejects with `NotSupportedError`. So nothing breaks as long as you look at `isHere`.

Often the browser has its own way to do the same. Put it in `index.ts`, and your components needn't know which one runs:

```ts
// src/plugins/voice/index.ts
import { hostPlugin } from '@auwla/universal/plugin';

const voice = hostPlugin<{
  say(text: string): void;
}>('voice');

/** Read `text` out loud. */
export async function say(text: string): Promise<void> {
  if (voice.isHere) {
    await voice.call('say', text);
  } else {
    speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }
}
```

On the phone, `Voice.java` would use Android's own `TextToSpeech` class for it.

---

## Plugins from npm

### Using one

Install it, and import it like any package:

```tsx
import { allContacts } from 'auwla-contacts';
```

The build stops the first time, and says which files use it:

```text
auwla: the package `auwla-contacts` brings native code (used in src/People.auwla).
Fix: If your app should have it, add this to native.config.ts: plugins: ['auwla-contacts']
```

Native code can do everything your app can, so you say once that you trust this package. The plugins in your own folders need no such line. If it needs a sensitive permission, that is a second line, as for your own:

```ts
// native.config.ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  plugins: ['auwla-contacts'],
  android: {
    permissions: ['READ_CONTACTS'],
  },
});
```

(`auwla-contacts` is an example name.)

### Publishing one

It is the same folder as a package. The native folders stand at its root, and `index.ts` is built to JavaScript as for any package:

```text
auwla-contacts/
  package.json
  src/index.ts
  dist/index.js          built from src/index.ts
  dist/index.d.ts
  android/Contacts.java
```

```json
{
  "name": "auwla-contacts",
  "version": "1.0.0",
  "type": "module",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  },
  "files": ["dist", "android", "desktop"],
  "peerDependencies": {
    "@auwla/universal": "*"
  }
}
```

- `files` must name `android` and `desktop`. Without that npm leaves them out, and the build says the plugin has no native code.
- Keep `import { hostPlugin } from '@auwla/universal/plugin'` as an import in the built file. Don't bundle Auwla into it.
- Say in your README which permissions it needs and why.

---

## Working on a plugin

**While you write**, run:

```bash
npx auwla android --watch
```

A change in a page shows on the phone at once. A change in the `android` folder has to be built, so the app is installed again by itself, which takes longer.

**To see what your Java does**, write to the phone's log:

```java
android.util.Log.i("Auwla", "the light is " + on);
```

[Reading Android logs](./config-and-cli.md#reading-android-logs-adb-logcat) shows the command that prints it. An error your plugin throws is there too, with the line it came from. On the desktop, `console.log` prints in the terminal.

**The Android project** that the build makes is in `.auwla/android`. You may look in it, but edit only the files in `src/plugins`: `.auwla` is written again at each build.

---

## When something goes wrong

### The build stops

| Message | What to do |
| --- | --- |
| ``the plugin "torch" has no native code: there is no `android` and no `desktop` folder beside …`` | Put the `android` folder beside the file that calls `hostPlugin` |
| `the plugin "card-reader" (…) has no android/CardReader.java` | Name the file as in [Names that must match](#names-that-must-match). Capitals count |
| ``… must begin with `package plugins.card_reader;` `` | Add that line above the imports |
| ``` `hostPlugin` needs the plugin's name written out ``` | Write `hostPlugin('torch')`, not a variable |
| `a plugin can't be called "…"` | Use small letters, digits and dashes |
| `two plugins are called "torch"` | Rename one, in all four places |
| `the plugin … needs READ_CONTACTS` | Add the line it prints to `native.config.ts` |
| `a library that a plugin uses needs …` | One of the `libraries.txt` brings a permission. Add the line it prints, or use another library |
| ``the package `…` brings native code`` | Add the line it prints, if you trust the package |
| `has a Gradle file` | Delete it, and put the libraries' addresses in `libraries.txt` |
| `is no library's address` | Write only `group:name:version`, without `implementation(…)` |
| `cannot find symbol` | Java doesn't know a name: an `import` is missing, or it is misspelled. The line above says which file and line |
| `unreported exception … must be caught or declared to be thrown` | Add `throws Exception` after the method's brackets |

### The app runs, and something is wrong

| What you see | Why, and what to do |
| --- | --- |
| `isHere` is `false` on the phone | The plugin has no `android` folder, or its `isHere()` gave `false` or failed. The phone's log says when it failed |
| `the plugin torch has no method set for the page` | Put `@FromPage` above the method, and make it `public`. On the desktop, name it in `fromPage` |
| `value 1 is a text, and should be a number` | The type in `index.ts` is not the one in Java. Values are counted from 1 |
| `value 1 is missing, and should be true or false` | You sent `null` or nothing to a `boolean`. Send a value, or take a `Boolean` |
| `which can't cross to the page` | The method gave something other than plain data. Put its parts in a `Map` |
| A call never ends | An `Answer` was never used. Look for a path without `ok` or `fail` |
| Android never asks its question | The person said no twice, so it asks no more: [open the settings](#when-the-person-says-no). To try again from the start, uninstall the app |
| `Only the original thread …` | Use [`onScreenThread`](#threads-what-runs-where) |

---

## Reference

### `hostPlugin(name)`, from `@auwla/universal/plugin`

| | |
| --- | --- |
| `plugin.isHere` | `true` when this device can do it |
| `plugin.call(method, ...values)` | Runs a native method. Gives a promise of what it answers |
| `plugin.on(event, listener)` | Runs `listener` for each event. Gives a function that stops it |

### `Plugin`, for Java and Kotlin (`dev.auwla.plugin`)

Methods you may write. All but `isHere()` and `onPush()` run on the plugin's own thread:

| | |
| --- | --- |
| `boolean isHere()` | Whether this phone can do it. Runs as the app opens: keep it under 5 ms. `true` if you leave it out |
| `void onListening(String event)` | The page's first listener for `event` has come |
| `void onStoppedListening(String event)` | Its last listener for `event` has gone |
| `void onPause()`, `void onResume()` | The person left the app, or came back |
| `void onDestroy()` | The app was closed |
| `boolean onPush(Context context, JSONObject message)` | Your server [sent a message](./push.md#ring-in-place-of-a-notification). `true` if you showed it yourself, `false` for the usual notification. Runs also while the app is closed, in an object of its own, without a screen |

Methods you can call:

| | |
| --- | --- |
| `emit(event, value)` | Tells the page. From any thread |
| `activity()` | The app's screen, through which you reach Android |
| `allows(permission)` | Whether the person allows it now |
| `ask(permission, then)` | Asks for one permission, or a list of them, then runs `then` |
| `startActivity(intent, then)` | Opens another app. `then` gets `done` and `data` |
| `onScreenThread(run)` | Runs something on the screen's thread |
| `onPluginThread(run)` | Runs something on the plugin's thread |

| Beside it | |
| --- | --- |
| `@FromPage` | Lets the page call the public method under it |
| `Answer` | `ok(value)`, `ok()` and `fail(name, message)`, for an answer that comes later |
| `AppPage.at(context, path)` | An intent that opens the app at a page. Works while the app is closed |

### `Plugin`, for the desktop (`@auwla/universal/desktop`)

| | |
| --- | --- |
| `static override fromPage = ['free']` | The methods the page may call |
| `isHere()` | Whether this PC can do it. `true` if you leave it out |
| `onListening(event)`, `onStoppedListening(event)` | As on the phone |
| `onDestroy()` | The window was closed |
| `this.emit(event, value)` | Tells the page |

### `native.config.ts`

| | |
| --- | --- |
| `android.permissions` | Sensitive permissions the app may have: `['READ_CONTACTS']` |
| `reasons` | Why, by the plugin's name: `{ contacts: 'To find your friends.' }` |
| `plugins` | npm packages that may bring native code: `['auwla-contacts']` |

### The files of an `android` folder

| | |
| --- | --- |
| `Torch.java` or `Torch.kt` | The plugin's class. Needed |
| other `.java` and `.kt` files | More of your classes, with the same `package` line |
| `libraries.txt` | Android libraries, one address on each line |
| `res/` | Images and other resources for native code |
| `AndroidManifest.xml` | Only for parts such as a service |

---

## What plugins can't do yet

- **Draw a native view inside a page**, such as Google's map. A plugin can open a screen of its own with `startActivity`. MapLibre, a map library in JavaScript, does not work in the page either: it needs a `Worker`.
- **Send bytes.** Text, numbers and lists cross, a picture or a recording doesn't. A small one can go as a base64 text.
- **Run on an iPhone.** [`npx auwla ios`](./running-and-publishing.md#in-an-iphone-simulator-npx-auwla-ios) leaves plugins out and names them, and `isHere` is `false` there, as in a browser.
