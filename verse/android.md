# Android

There are three things to do, and you do the first only once per PC.

1. [Set up your PC](#1-set-up-your-pc)
2. [Run the app on your phone](#2-run-the-app-on-your-phone)
3. [Publish it](#3-publish-it), when it is ready for other people

## 1. Set up your PC

You need a JDK, version 17 to 24, and Google's Android tools. You don't need Android Studio or
administrator rights.

```bash
npx auwla android --setup
```

This downloads Google's tools. Google asks you to accept its terms: type `y`.

If you have several Java versions, Auwla picks one that works. On Windows, `scoop install
temurin21-jdk` (from Scoop's `java` bucket) gives you a suitable one.

## 2. Run the app on your phone

1. On the phone, turn on **Developer options**, then **USB debugging**.
2. Connect it by USB, and accept the question it shows.
3. Run:

```bash
npx auwla android
```

The app is built, installed and opened. The first build takes a few minutes, as it downloads the
build tools.

If the app has a server, it runs on your PC and the phone reaches it through the cable. So keep the
cable in, and press Ctrl+C when you are done. Away from the cable, this copy of the app has no
server to talk to.

## 3. Publish it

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

**2. Make the key.** Once, ever:

```bash
npx auwla android --create-key
```

It prints where it put two files: the key and its password. Copy both somewhere safe, such as a
password manager. Never put them in Git.

**3. Build the release:**

```bash
npx auwla android --release
```

You get two files in `dist/`:

| File | What it is for |
| --- | --- |
| `<name>.aab` | Upload this one to Google Play. |
| `<name>-release.apk` | Try this one on your own phone first. Uninstall the development copy before installing it. |

**For each update**, raise `version` and run step 3 again.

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
| `--setup` | Installs Google's Android tools. Once per PC. |
| `--create-key` | Makes the key releases are signed with. Once per app. |
| `--release` | Builds the app to publish. |
| `--server <url>` | Uses this server, whatever the settings say. |
| `--port <number>` | Runs the server on your PC on another port. The default is 3001. |
| `--log-network` | Writes each request to the phone's log, to find out why one fails. |

## When something goes wrong

| What you see | What to do |
| --- | --- |
| `needs a JDK, version 17 to 24` | Install one, or set `JAVA_HOME` to its folder. |
| `the Android SDK … lacks …` | Run `npx auwla android --setup` again. |
| `No phone is connected` | Check the cable, and that USB debugging is on. |
| `The phone has not allowed this PC yet` | Unlock the phone and accept the question. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The phone has a copy signed with another key. Uninstall it first. This also deletes what that copy saved. |
| `there is no key on this PC` | Run `--create-key` for a new app. For one you already published, copy your two key files to the folder the message names. |
