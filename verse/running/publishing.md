# Publish for Android

The copy you run while developing is only for you. The one other people install is called a
**release**. It differs in two ways: it talks to your real server on the internet, and it is signed.

## What signing is

Every published Android app is signed with a **key**, a small file that only you have. It is like
your signature on a letter: it proves an update really comes from you. When you send version 2, the
phone checks that it has the same signature as version 1, and refuses it if not.

So you make the key once, and use the same one for as long as the app exists.

## Steps

**1. Describe the app** in `native.config.ts` ([all settings](../reference/settings.md)):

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

## Build it on a server

To build a release where nobody can answer questions, such as in GitHub Actions, give the key in the environment: `AUWLA_KEYSTORE` (the path of the key file), `AUWLA_KEYSTORE_PASSWORD`, `AUWLA_KEY_ALIAS` and `AUWLA_KEY_PASSWORD`.
