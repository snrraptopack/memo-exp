# Android

Two commands do everything:

| Command | What it does |
| --- | --- |
| `npx auwla android` | Puts the app on your phone, to try while you work. |
| `npx auwla android --release` | Builds the app to publish. |

If something is missing the first time, they tell you and offer to get it.

## Run the app on your phone

You need a JDK, version 17 to 24. If you have several Java versions, Auwla picks one that works. On
Windows, `scoop install temurin21-jdk` (from Scoop's `java` bucket) gives you a suitable one.

1. On the phone, turn on **Developer options**, then **USB debugging**.
2. Connect it by USB, and accept the question it shows.
3. Run:

```bash
npx auwla android
```

The first time, it asks to install Google's Android tools: press Enter, then type `y` to accept
Google's terms. You don't need Android Studio or administrator rights. The first build takes a few
minutes, as it downloads more.

Then the app is built, installed and opened.

If the app has a server, it runs on your PC and the phone reaches it through the cable. So keep the
cable in, and press Ctrl+C when you are done. Away from the cable, this copy of the app has no
server to talk to.

## Publish it

The copy you run while developing is only for you. The one other people install is called a
**release**. It differs in two ways: it talks to your real server on the internet, and it is signed.

### What signing is

Every published Android app is signed with a **key**, a small file that only you have. It is like
your signature on a letter: it proves an update really comes from you. When you send version 2, the
phone checks that it has the same signature as version 1, and refuses it if not.

So you make the key once, and use the same one for as long as the app exists.

### Steps

**1. Describe the app** in `native.config.ts` ([all settings](./settings.md)):

```ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'My App',
  id: 'com.yourcompany.myapp',
  version: '1.0.0',
  icon: './icon.png',
  // Only if the app has a server. It must start with https.
  server: 'https://api.yourapp.com',
});
```

**2. Build the release:**

```bash
npx auwla android --release
```

The first time, it asks to make the app's key. Say yes, and it prints where it put two files: the
key and its password. Copy both somewhere safe, such as a password manager. Never put them in Git.

You get two files in `dist/`:

| File | What it is for |
| --- | --- |
| `<name>-release.apk` | The app. Send it to any phone, by mail or chat, and open it there to install it. |
| `<name>.aab` | Only for uploading to Google Play. A phone can't install it. |

With your phone connected, it offers to install the app for you. The copy you develop with is signed
with another key, so Android asks for that one to be removed first. The command does it when you say
yes; what that copy saved goes with it.

**For each update**, raise `version` and run step 2 again.

## The 16 KB rule

Google Play asks that apps "support 16 KB page sizes". This is **not** about the size of your app.

A phone hands out memory in blocks, called pages. They were always 4 KB; some newer phones use
16 KB, which is faster. An app's native libraries have to be laid out so that they load in either.
Libraries built only for 4 KB may not load on a 16 KB phone.

You have nothing to do. The libraries for phones in an Auwla app support both. Some of the ones for
PC emulators don't, so a release leaves those out.

## All the options

| Option | What it does |
| --- | --- |
| `--release` | Builds the app to publish. |
| `--server <url>` | Uses this server, whatever the settings say. |
| `--port <number>` | Runs the server on your PC on another port. The default is 3001. |
| `--log-network` | Writes each request to the phone's log, to find out why one fails. |

## When something goes wrong

| What you see | What to do |
| --- | --- |
| `needs a JDK, version 17 to 24` | Install one, or set `JAVA_HOME` to its folder. |
| `the Android tools were not all installed` | Run the command again. It continues where it stopped. |
| `No phone is connected` | Check the cable, and that USB debugging is on. |
| `The phone has not allowed this PC yet` | Unlock the phone and accept the question. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The phone has a copy signed with another key. Remove that copy from the phone, then install again. This also deletes what it saved. |
| It asks whether this is the first release, and it isn't | Answer no. Copy the app's two key files from your other PC, or your backup, to the folder it names. |
