# Native apps

An Auwla app, written for a browser with HTML tags and CSS, runs on the desktop and on phones too. The
package is `packages/universal`. It builds the app for
[Lynx](lynx.md), which draws native views.

```tsx
export function Greeting({ name }: { name: string }) {
  <style>
    .card { padding: 12px; border-radius: 8px; }
  </style>

  return (
    <main class="card">
      <head>
        <title>"Hello, {name}"</title>
      </head>
      <p>"Hello, {name}"</p>
    </main>
  )
}
```

In a browser this is a `<main>` and a `<p>`, as in any web app. On Lynx it is a native view with native text, and the
title is the window's. The app has no imports for it and does not ask where it runs. `universal: true` in its Vite config is
all it takes ([how](lynx.md#use-it-in-an-app)).

[verse/](../verse/README.md) is the guide for people who build such apps. The pages here are for those who work on
the native target itself.

## Reading order

1. [Native target](lynx.md): the package, the desktop build, the native tree, styles, bundle sizes, saved values, the
   window's title and menus, phones and the smoke tests.
2. [HTML tags](html-elements.md): how `<main>`, `<h1>`, `<button>` and a `<form>` become native elements.
3. [Long lists](long-lists.md): how a phone makes only the rows near the reader, and what to look at when you change it.
4. **[Lynx's two style engines](lynx-style-engines.md)**: read it before you change a setting of Lynx's engine or take a new
   version of Lynx. It has what broke when we did, and all that has to be checked first, on a phone and on the desktop.
5. [`window`, `document` and `navigator`](window.md): where each of them is made, and how to add a name.
6. [Native APIs](native-apis.md): what an app can ask a phone or a PC for.
7. [WebGL](webgl.md): how a page draws with the graphics chip, and what another platform needs for it.
8. [Plan](plan.md): the checks, and what remains unverified.
9. [Speed on the phone: what is left](speed-later.md): where it stands, and what to try next.

An app that starts slowly or freezes on Android writes down why, in `.auwla/app-report.txt`:
[how to read it](lynx.md#read-how-the-app-starts-and-why-it-froze).

Use the existing [Auwla authoring rules](../wiki2/syntax.md) and
[project ground rules](../wiki/rules.md).

## Who does what

| Part | What is its own |
| --- | --- |
| Auwla's compiler and runtime | State, derived values, effects, lists, when a component comes and goes. They know nothing of Lynx |
| The page (`lynx/`, `elements/`, `apis/`) | The part of the DOM that apps and the runtime use, over Lynx's elements |
| The host (`desktop/`, `android/`) | The window, its menus, the network, files, permissions |

Only `packages/universal` depends on Lynx, so a web app builds without any of it.

## Decisions

| Direction |
| --- |
| An app has HTML tags and CSS, and no second set of components for native. |
| What a browser does is right. Where Lynx differs, the framework closes the gap for every app, and no app works around it. |
| `localStorage`, `fetch`, `history` and the like are the web's own, on every target. |
| A component's `<head>` title is the window's title on the desktop, and window menus are in `<head>` beside it: `<menu>` and `<menuitem>`. A browser leaves the menus out. |

## Run the apps on the web

From the repository root, with workspace dependencies installed, run

```powershell
bun run --cwd packages/universal/tests/fixtures/todo vite
bun run --cwd packages/universal/tests/fixtures/counter vite
bun run --cwd packages/universal/tests/fixtures/places vite
```

Huddle, the chat app, has a server. Build it and start the server, then open `http://localhost:3000` in two tabs:

```powershell
bun run huddle:build
bun run huddle:start
```

[Run them on the desktop](lynx.md#run-on-windows) with Lynxtron.

Check an app's types, `.auwla` files too, with

```powershell
bun run --cwd packages/jsx-plus build
bun run tsc -p packages/universal/tests/fixtures/todo --runExternalCode
```
