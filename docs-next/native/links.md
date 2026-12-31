# Links That Open Your App

Ama sends Kofi a message: "Come and see: https://yourapp.com/alert/7". Kofi has your app on his phone. He taps the link, and your **app** opens on alert 7. Esi hasn't got the app. She taps the same link, and her browser opens the same page on your **website**.

That is what this page sets up: one address for everybody, and the phone picks the best place for it.

You write one line in your app and put one small file on your website. There is no Java and no XML.

**On this page**

1. [How it works](#how-it-works)
2. [Step 1: name the pages](#step-1-name-the-pages)
3. [Step 2: try it while you develop](#step-2-try-it-while-you-develop)
4. [Step 3: tell the phones that the app is yours](#step-3-tell-the-phones-that-the-app-is-yours)
5. [Step 4: publish on Google Play](#step-4-publish-on-google-play)
6. [How to write a link](#how-to-write-a-link)
7. [What the person sees](#what-the-person-sees)
8. [Where it works](#where-it-works)
9. [When something goes wrong](#when-something-goes-wrong)

---

## How it works

Your app and your website have the same pages, since they are the same code. `/alert/7` is alert 7 in both. So the phone only has to know two things:

```text
 your app says:       "I can open https://yourapp.com/alert/…"      native.config.ts
 your website says:   "Yes, that app is mine."                      /.well-known/assetlinks.json
```

**Why does the website have to agree?** Otherwise any app could say that it opens your bank's links. Android asks the website once, when your app is installed. If the website says nothing, links go on opening the browser, as before.

Android calls these **App Links**.

---

## Step 1: name the pages

Add `links` to `native.config.ts`, the file beside your `vite.config.ts`:

```ts
// native.config.ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'Watch',
  id: 'com.example.watch',
  server: 'https://yourapp.com',
  links: ['/alert/:id', '/invite/*'],
});
```

- **`links`** has the pages, written **as your routes are written**. `:id` stands for anything, as it does in `<Alert route="/alert/:id" />`.
- **`server`** is your website's address. The links are on that website.

You change nothing in the pages. The app opens at the link's page, and the route gets its parameters as ever:

```tsx
import { route } from '@auwla/router';

function Alert() {
  return <h1>"Alert {route.params.id}"</h1>;
}

export function App() {
  return <Alert route="/alert/:id" />;
}
```

What comes after a `?` or a `#` arrives too: `https://yourapp.com/alert/7?from=ama`.

---

## Step 2: try it while you develop

Put the app on your phone, as usual:

```bash
npx auwla android
```

The website knows nothing of this copy yet, so a link you tap still opens the browser. But your PC can open a link **in your app**, through the USB cable. In PowerShell:

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb shell am start -a android.intent.action.VIEW -d "https://yourapp.com/alert/7" com.example.watch
```

On a Mac:

```bash
~/Library/Android/sdk/platform-tools/adb shell am start -a android.intent.action.VIEW -d "https://yourapp.com/alert/7" com.example.watch
```

Put your own `id` at the end. The app opens on alert 7. Try it three times: with the app closed, with the app open, and with another app in front.

If it says `unable to resolve Intent`, no page in `links` fits that address.

---

## Step 3: tell the phones that the app is yours

Build a release:

```bash
npx auwla android --release
```

After the names of the two finished files, it prints what your website has to say. It looks like this:

```text
Links to yourapp.com open the app once the website says that it may. Save this as
public/.well-known/assetlinks.json, and put your server online again:

  [
    {
      "relation": [
        "delegate_permission/common.handle_all_urls"
      ],
      "target": {
        "namespace": "android_app",
        "package_name": "com.example.watch",
        "sha256_cert_fingerprints": [
          "14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5"
        ]
      }
    }
  ]
```

The long number is the **fingerprint** of the key that your app is signed with. Nobody but you has that key, so nobody else can make an app that fits. The fingerprint itself is no secret.

1. Make a folder called `.well-known` in your project's `public` folder. The dot is part of the name.
2. Save the text there as `assetlinks.json`. Copy what **your** build printed, not the example above.
3. Put your website online again, as you always do. See [Deploying](../deploying.md).
4. Open `https://yourapp.com/.well-known/assetlinks.json` in a browser. You should see the text. Android reads it from there.
5. Now install `dist/<name>-release.apk` on your phone, and tap a link in a message.

```text
public/
└── .well-known/
    └── assetlinks.json
```

Android asks your website **when the app is installed**. So put the file online first and install afterwards.

---

## Step 4: publish on Google Play

Google Play signs your app once more, **with a key of its own**. So the copy that people get from there has another fingerprint than the one you built, and your file has to name both:

1. Upload your app to Google Play Console.
2. Find the page about **app signing** there, and copy the SHA-256 fingerprint of the **app signing key**.
3. Add it to the list in `assetlinks.json`, and put your website online again:

```json
"sha256_cert_fingerprints": [
  "14:6D:E9:83:… the one your build printed",
  "9A:4F:02:7C:… the one from Play Console"
]
```

Without this step, links work for you, and for nobody who got the app from Google Play.

---

## How to write a link

| In `links` | Opens the app for | Not for |
| --- | --- | --- |
| `'/about'` | `/about` | `/about/team` |
| `'/alert/:id'` | `/alert/7`, `/alert/kofi` | `/alert`, `/alerts` |
| `'/invite/*'` | `/invite/7`, `/invite/a/b/c` | `/invite` |
| `'/'` | the website's address alone, `https://yourapp.com` | any other page |
| `'/*'` | every page | |

- **Name only pages the app really has.** For the others the browser is better: your terms, your blog, the page where people get the app.
- **`:id` reaches further than in a route.** Android doesn't stop at a slash there, so `'/alert/:id'` also opens the app for `/alert/7/edit`.
- **The `*` comes last**, after a slash.

### Another website, or several

`links` are on `server`. If your pages are on another address than your server, or on more than one, write the whole address:

```ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  id: 'com.example.watch',
  server: 'https://api.yourapp.com',
  links: [
    'https://yourapp.com/alert/:id',
    'https://www.yourapp.com/alert/:id',
  ],
});
```

For Android, `yourapp.com` and `www.yourapp.com` are two websites. **Each** needs the file, and must answer with the file itself, not by sending the phone on to the other one.

---

## What the person sees

- **The app was closed:** it opens on the link's page. The phone's back button leads from there to your first page.
- **The app was open:** the page is shown over the one that was there, and back returns to it.
- **The page needs signing in:** the route decides, as it does on your website. See [Cookies and sign-in](../server-auth.md).
- **The person can turn it off**, in the phone's settings for your app, under "Open by default". The links then open the browser.

A link opens a page and nothing more. Anyone can write one, so don't let a page **do** something as it opens:

```tsx
// Not like this: whoever gets Kofi to tap the link deletes his alert.
function Remove() {
  void removeAlert(route.params.id);
  return <p>"Deleted"</p>;
}

// Like this: the page asks, and the person decides.
function Remove() {
  return <button @click={void removeAlert(route.params.id)}>"Delete this alert"</button>;
}
```

---

## Where it works

| Where | Does a link open the app? |
| --- | --- |
| Android | Yes: from messages, mails, other apps, and websites in Chrome |
| An address typed into the browser | No. The person asked for the browser |
| Desktop window (`npx auwla desktop`) | No. Links open the browser |
| iPhone | Not yet, as there is no iPhone app yet |

---

## When something goes wrong

Ask the phone what it knows. In PowerShell, with `$adb` from [step 2](#step-2-try-it-while-you-develop):

```powershell
& $adb shell pm get-app-links com.example.watch
```

It prints a line for each website. `yourapp.com: verified` is what you want to see.

**The link opens the browser, and the line does not say `verified`.** The phone hasn't got a yes from the website:

| What is the case | What to do |
| --- | --- |
| The file doesn't open in your browser | It isn't online, or not at `/.well-known/assetlinks.json` |
| It opens, but at another address than you typed | The website sends visitors on, such as from `yourapp.com` to `www.yourapp.com`. Name the address in `links` that answers itself |
| You installed the app before the file was there | Run `& $adb shell pm verify-app-links --re-verify com.example.watch`, wait a minute and look again. Or install the app again |
| It works with your own release, and not with the app from Google Play | Add [Google Play's fingerprint](#step-4-publish-on-google-play) |
| You installed with `npx auwla android` | That copy is signed with a key for developing. Install the release, or open links [through the cable](#step-2-try-it-while-you-develop) |

**It says `verified`, and something is still wrong:**

| What you see | What to do |
| --- | --- |
| The link opens the browser | Look at "Open by default" in the phone's settings for your app, and whether the page is in `links` |
| The app opens, but shows no page | `links` names a page that no `route` of the app has |

**The build stops** at a link that no phone could match, and says which one:

| The build says | What to do |
| --- | --- |
| `Write a page as your routes are written` | Start with a slash, end without one, and put a `*` only at the end |
| `there is no server to say which website that is on` | Add `server`, or write the link's whole address |
| `only a website with https and no port can have links that open an app` | `server` is a test address. Write the link's whole address: `https://yourapp.com/alert/:id` |

**Next:** [News from your server](./push.md), whose notifications open a page of your app in the same way.
