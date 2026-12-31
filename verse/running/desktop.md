# On the desktop

```bash
npx auwla desktop
```

It builds the app and opens it in a window. If the app has a server, it runs on your PC too, on port 3001
unless you say otherwise with `--port`.

## The window's title and menus

They go in a `<head>`, beside each other:

```auwla
<head>
  <title>"{left} left · Tasks"</title>
  <menu label="File">
    <menuitem label="New task" shortcut="CmdOrCtrl+N" onSelect={addTask} />
    <menuitem label="Clear finished" disabled={finished === 0} onSelect={clearFinished} />
  </menu>
</head>
```

- They follow your state, and go when the component goes.
- Menus with the same `label` join into one, so a page can add to the menu of the whole app.
- Each needs a `label`: what it says.
- A `<menu>` inside a `<menu>` is a submenu.
- `CmdOrCtrl` is Ctrl on Windows and Linux.
- A browser and a phone show no menus, so give people another way to do the same.

## The window's size, and a title bar of your own

```ts
// native.config.ts
export default defineNative({
  name: 'Tasks',
  desktop: { width: 1000, height: 700, minWidth: 400, titleBar: 'none' },
});
```

With `titleBar: 'none'` the system draws no bar, and your page starts at the window's upper edge. [Your own title
bar](../../docs-next/native/desktop.md#your-own-title-bar) shows how to draw one, step by step.

## Give it to other people

```bash
npm install -D electron-builder
npx auwla desktop --release
```

It makes one file in `dist/` that installs the app: an `.exe` on Windows, a `.dmg` on a Mac, an `.AppImage` on Linux. Only the one for Windows
has been tried. [What to set first, and the warning that people see](../../docs-next/native/desktop.md#give-the-app-to-other-people).

## When something goes wrong

Each run writes `.auwla/desktop-report.txt` in your app's folder: the pages you opened, what you clicked, mistakes in your code, what Lynx
prints, and at the end how the app closed. The last lines are what happened just before.

If the app closes by itself, the terminal says so too, and names the file. A new run starts a new report, so copy it first if you want to
keep it.

## Not yet

- An installer that is signed, so that Windows and a Mac don't warn of it.
- An app that looks for updates by itself.
