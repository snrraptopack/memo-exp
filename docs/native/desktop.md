# The desktop app

Your app can run in a window of its own on a computer, outside the browser. This page covers that window: its size, its title and menus, a title bar that you draw yourself, and how to make an installer that you can give to other people.

- [Open the app in a window](#open-the-app-in-a-window)
- [The size of the window](#the-size-of-the-window)
- [The title and the menus](#the-title-and-the-menus)
- [Your own title bar](#your-own-title-bar)
- [Give the app to other people](#give-the-app-to-other-people)
- [When something goes wrong](#when-something-goes-wrong)

---

## Open the app in a window

```bash
npx auwla desktop
```

This builds your app and opens it. The program around your page is called Lynxtron. A project made with the universal starter has it already; in another one, install it with `npm install -D @lynx-js/lynxtron`.

If your app has an Auwla server, the command starts it on your PC on port `3001`. `--port 3002` uses another port, and `--server https://staging.yourapp.com` uses a server that runs somewhere else.

---

## The size of the window

The window opens with a page of 480 by 720 pixels. Choose another size in `native.config.ts`, the file beside `vite.config.ts` that describes your native app:

```ts
// native.config.ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'Notes',
  background: { light: '#ffffff', dark: '#18181b' },
  desktop: {
    width: 1000,
    height: 700,
    minWidth: 400,
    minHeight: 300,
  },
});
```

| Setting | What it does | If you leave it out |
| --- | --- | --- |
| `desktop.width`, `desktop.height` | The size of the page when the window opens | `480` and `720` |
| `desktop.minWidth`, `desktop.minHeight` | The smallest the person can make the window | no limit of yours |
| `desktop.titleBar` | `'system'` for the usual title bar, `'none'` to [draw your own](#your-own-title-bar) | `'system'` |

`background` is the color under your page. You see it wherever your page paints nothing, and while the app opens. The window takes the dark one while the PC is set to a dark look.

`icon` in the same file is the app's icon, in the window and in the taskbar.

---

## The title and the menus

They go in a [`<head>`](../head-management.md), in any component:

```tsx
export function TasksPage() {
  let left = 3;
  let finished = 1;

  function addTask() { left++; }
  function clearFinished() { finished = 0; }

  return (
    <main>
      <head>
        <title>"{left} left · Tasks"</title>
        <menu label="File">
          <menuitem label="New task" shortcut="CmdOrCtrl+N" onSelect={addTask} />
          <menuitem label="Clear finished" disabled={finished === 0} onSelect={clearFinished} />
        </menu>
      </head>
      <h1>"Tasks"</h1>
    </main>
  );
}
```

- They follow your state, and go away when the component does.
- Menus with the same `label` become one, so a page can add to a menu of the whole app. A `<menu>` inside a `<menu>` is a submenu.
- `CmdOrCtrl` is `Cmd` on a Mac, and `Ctrl` on Windows and Linux.
- Browsers and phones show no menus. Give people another way to do the same things in the page.

---

## Your own title bar

The bar at the top of a window belongs to the system: it has your app's icon, the title and the buttons. Many apps draw their own instead, in their own colors, with a search field or tabs in it. You do that with HTML and CSS.

### Step 1: turn the system's bar off

```ts
// native.config.ts
export default defineNative({
  name: 'Notes',
  desktop: { titleBar: 'none' },
});
```

Your page now starts at the upper edge of the window. The icon, the title and the buttons are gone, and nothing is left to move the window by. The next steps bring back what you want of that.

### Step 2: draw the bar

```tsx
// src/TitleBar.auwla
export function TitleBar() {
  let isMaximized = false;

  $effect(() => {
    const maximized = window.matchMedia('(display-state: maximized)');
    const read = () => { isMaximized = maximized.matches; };
    read();
    maximized.addEventListener('change', read);
    return () => maximized.removeEventListener('change', read);
  });

  return (
    <header class="bar">
      <span class="name">"Notes"</span>
      <button class="button" aria-label="Minimize" onClick={() => { window.minimize(); }}>"–"</button>
      if (isMaximized) {
        <button class="button" aria-label="Restore" onClick={() => { window.restore(); }}>"❐"</button>
      } else {
        <button class="button" aria-label="Maximize" onClick={() => { window.maximize(); }}>"□"</button>
      }
      <button class="button close" aria-label="Close" onClick={() => { window.close(); }}>"✕"</button>
    </header>
  );
}

<style>
  /* In a browser and on a phone there is no bar. */
  .bar { display: none; }

  @media (display-mode: borderless), (display-mode: window-controls-overlay) {
    .bar {
      display: flex;
      align-items: center;
      height: 40px;
      padding-left: env(titlebar-area-x, 12px);
      background: #4f46e5;
      color: white;
      app-region: drag;
    }
  }

  /* A Mac keeps its own three buttons. */
  @media (display-mode: window-controls-overlay) {
    .button { display: none; }
  }

  .name { flex: 1; font-size: 13px; }

  .button {
    width: 46px;
    height: 40px;
    padding: 0;
    border: 0;
    background: transparent;
    color: white;
    app-region: no-drag;
  }
  .button:hover { background: rgba(255, 255, 255, 0.2); }
  .close:hover { background: #e81123; }
</style>
```

### Step 3: put it above your pages

The bar stays where it is when the page below it scrolls, because only `<main>` scrolls:

```tsx
// src/App.auwla
import { TitleBar } from './TitleBar.auwla';

export function App() {
  return (
    <div class="app">
      <head><title>"Notes"</title></head>
      <TitleBar />
      <main class="page">
        <h1>"My notes"</h1>
      </main>
    </div>
  );
}

<style global>
  html, body, #root { height: 100%; margin: 0; }
</style>

<style>
  .app { display: flex; flex-direction: column; height: 100%; }
  .page { flex: 1; min-height: 0; overflow-y: auto; padding: 20px; }
</style>
```

Run `npx auwla desktop`. You can move the window by the bar, and the buttons work.

### What each part does

**What the window is moved by.** `app-region: drag` makes an element a handle: the person presses there and drags the window. Everything in that element is part of the handle, so a button in it can't be pressed until it has `app-region: no-drag`. The same goes for a field or a link.

```css
/* Not like this: the buttons are part of the handle, and pressing one does nothing. */
.bar { app-region: drag; }

/* Like this */
.bar { app-region: drag; }
.bar button { app-region: no-drag; }
```

Write it in a style sheet. In an element's own `style` attribute it does nothing.

**The buttons.** `window` has a function for each:

| Call | What it does |
| --- | --- |
| `window.minimize()` | Puts the window away in the taskbar |
| `window.maximize()` | Makes it as large as the screen |
| `window.restore()` | Gives it back the size it had before |
| `window.close()` | Closes it |

A browser's tab and a phone don't have the first three. A bar that is `display: none` there never calls them. If you call one from somewhere else, ask first: `if ('minimize' in window) { … }`.

**Which app has the bar.** `display-mode` is a question for `@media` and `matchMedia`, as `min-width` is:

| Question | Where it holds |
| --- | --- |
| `(display-mode: borderless)` | Windows and Linux, with `titleBar: 'none'` |
| `(display-mode: window-controls-overlay)` | a Mac, with `titleBar: 'none'` |
| `(display-mode: standalone)` | every other native app: a window with the system's bar, and a phone |
| `(display-mode: browser)` | a browser's tab |

**How large the window is.** `(display-state: maximized)` holds while the window is as large as the screen. The person can also get there without your buttons, so the bar above listens for the change instead of remembering which button was pressed. The other values are `normal`, `minimized` and `fullscreen`.

**A Mac's three buttons.** The red, yellow and green button stay in the upper left corner, over your page, because people on a Mac look for them there. `env(titlebar-area-x)` is how far they reach, so padding of that width keeps your title clear of them. Elsewhere there is no such space, and the second value counts: `12px` in the example.

### Good to know

- **Menus.** On Windows and Linux the menus of your `<head>` stand in the system's bar. Without that bar nobody sees them, so give their actions a place in your page. A Mac shows menus at the top of the screen, either way.
- **The title** in your `<head>` still counts: the taskbar shows it.
- **Maximizing.** On Windows a window with the system's bar grows to its new size, and one with your own bar changes at once. It is out of sight for a moment, about a tenth of a second, while the page is drawn for the new size.
- **Paint all of your page.** Where it paints nothing, the window shows `background` from `native.config.ts`.
- **Windows 11's layouts.** Resting the mouse on the system's maximize button offers places for the window. Your own button doesn't have that. `Windows key + Z` still does it.

---

## Give the app to other people

`npx auwla desktop` runs the app only on your own PC, as you work on it. `--release` makes one file that other people open to install it.

> **How far this is.** Installing, opening and removing the app has been tried on Windows. The same command makes a disk image on a Mac and an AppImage on Linux, and neither has been tried yet.

### Step 1: install the packer

```bash
npm install -D electron-builder
```

It puts the app, its icon and an installer together. Auwla writes its settings for you.

### Step 2: describe the app

```ts
// native.config.ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'Notes',
  id: 'com.yourcompany.notes',        // Permanent. Don't change it after you gave the app to someone
  version: '1.0.0',                   // Raise it for each update
  icon: './icon.png',                 // A square PNG, 512 pixels or more
  server: 'https://api.yourapp.com',  // Only if your app has a server. It must start with https://
});
```

The app you give away talks to `server`, and not to the server on your PC. [Put your server online](../deploying.md) first.

### Step 3: make it

```bash
npx auwla desktop --release
```

The first time, this downloads the program that goes in the app, which takes a few minutes. You get one file in `dist/`:

| You run it on | You get | The person who gets it |
| --- | --- | --- |
| Windows | `notes-1.0.0-x64.exe` | opens it. It installs the app and starts it |
| A Mac | `notes-1.0.0-arm64.dmg`, or `x64` on an older Mac | opens it, and drags the app into Applications |
| Linux | `notes-1.0.0-x86_64.AppImage` | makes it a program with `chmod +x`, and opens it |

Each can be made only on its own system. To have all three without three computers, run the command in GitHub Actions, on `windows-latest`, `macos-latest` and `ubuntu-latest`.

The size of a small app's Windows installer is about 26 MB. Most of that is Lynxtron.

### The warning when someone opens it

Windows and macOS warn about an app from the internet that nobody has signed. Signing means that a company the system trusts has checked who you are.

- **Windows** says that it protected the PC. The person presses **More info**, then **Run anyway**. A certificate for signing code, which you buy, ends the warning.
- **A Mac** refuses the app until Apple has checked it. That needs an Apple developer account.

Auwla doesn't sign the app for you yet.

### Updates

Raise `version`, run the command again, and give people the new file. Installing it replaces the old app and keeps what the app saved. The app doesn't look for updates by itself.

### What the installed app does

- It opens once. Starting it again brings the window that is open to the front.
- What it saves, such as `localStorage` and cookies, is in the person's own folder for app data, apart from the copy you develop with.
- Your code is in the app as plain files, which anyone can open. **Never put a password or a secret key in it.** Keep those on your server.

---

## When something goes wrong

Each run of `npx auwla desktop` writes `.auwla/desktop-report.txt`: the pages you opened, what you clicked, mistakes in your code, and how the app closed. The last lines are what happened just before. A new run starts a new report, so copy it first if you want to keep it.

| What you see | What to do |
| --- | --- |
| `packing an app for the desktop needs electron-builder` | `npm install -D electron-builder` |
| `` `desktop.width` must be a whole number of pixels `` | Write a number without quotes: `width: 900` |
| `` `desktop.titleBar` must be 'system', or 'none' … `` | Write one of the two |
| The window can't be moved | Nothing in your page has `app-region: drag` |
| A button in your bar does nothing | Give it `app-region: no-drag` |
| Your bar also shows in the browser | Begin with `.bar { display: none; }`, and show it in the `@media` of step 2 |
