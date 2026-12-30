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

## When something goes wrong

Each run writes `.auwla/desktop-report.txt` in your app's folder: the pages you opened, what you clicked, mistakes in your code, what Lynx
prints, and at the end how the app closed. The last lines are what happened just before.

If the app closes by itself, the terminal says so too, and names the file. A new run starts a new report, so copy it first if you want to
keep it.

## Not yet

- Making an app that others can install. For now the window is for you, while you work.
- Dark mode: the window stays light.
