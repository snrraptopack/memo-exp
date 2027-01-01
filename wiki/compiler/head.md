# Page head

**Folder:** `features/head/`.

`<head>` in a component puts its title, meta and link tags in the document's head while the component is on the page.
The server writes them in the HTML it sends, where search engines and link previews read them.

```auwla
<head>
  <title>"{page.symbol} · Desk"</title>
</head>
```

## How it works

- **Compiler** (`lower.ts`, `index.ts`): as the file is read, `<head>…</head>` becomes `{$headValue(<>…</>)}`. From there on it is a
  value like any other, so its tags follow what they read. A component that shows a `<head>` is never compiled as a row
  without an entity (`optimize/row-lists.ts`, `showsHead`), as its depth decides who wins.
- **Runtime** (`runtime/src/head.ts`): makes the tags off the page. Each time a block comes, changes or goes, the head is
  worked out again. Tags have a key: `title`, `meta[name]`, `meta[property]`, `link[rel=canonical]`. For each key the
  deepest component wins, and of two at one depth the later one. Other tags all show. In `document.head` they carry
  `data-aw-head`. A tag of `index.html` with the same key is put aside, and comes back when nobody sets that key.
- **Server** (`server/src/page-head.ts`): reads the winners after the first render and writes them before `</head>`. A
  page that streams waits for that render only. The template's own tag goes in `<template data-aw-head-original>`, so
  that the browser can bring it back.
- **Native:** a page without a `document.head` gives the app a target (`setHeadTarget`), which gets the winners as plain
  data after each change. A page that is kept behind another takes its blocks out meanwhile (`setHeadAside`).
- **JSX+** puts no scope attribute on these tags, as no style applies to them.

## Rules

- `<head>` takes no attributes, and one `<title>`.
- It holds `title`, `meta`, `link`, window menus, and expressions such as an `if`. Anything else stops the build, which
  also catches `<head>` written for `<header>`.
- What a block reads later, such as data that arrives while the page streams, reaches the browser's head and not the
  HTML that was sent.

## Window menus

A desktop app's menus are written in `<head>` too: `<menu label>` with `<menuitem label>` and more menus in it. An item
takes `shortcut`, `disabled` and `onSelect`, and its label is its words. A missing label is AW-H004, and anything else
in a menu AW-H005.

- A browser and a server leave them out. A head target gets them through `showMenus`.
- Menus with the same label become one, the shallowest component's items first.
- An item keeps its id while it lives. The window calls `selectHeadMenuItem(id)`, which fires `select` on it. A disabled
  item does nothing.

## Tests

`features/head/head.test.ts`, `server/tests/page-head.test.ts`, and a dev server's HTML in `packages/vite/tests`.
