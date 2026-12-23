# Page head

`<head>` written in a component puts its title, meta and link tags in the document's head while the
component is on the page. Search engines and link previews read the HTML the server sends, so the
server writes them there too.

```tsx
function AnalysisPage() {
  const page = $routed(async ({ params }) => loadAnalysis(params.id));
  return (
    <section>
      <head>
        <title>"{page.symbol} · Desk"</title>
      </head>
      …
    </section>
  );
}
```

## What it does

- **Compiler** (`src/features/head/lower.ts`, exported by `src/features/head/index.ts`), at parse time after slots (`core/parse/index.ts`,
  `lowerMarkup`): `<head>…</head>` becomes `{$headValue(<>…</>)}`, `headValue` imported from
  the build's runtime module (`runtimePath`, default `@auwla/runtime`), as every other runtime
  call is, so a build with its own runtime entry keeps one runtime. Only the tags are rewritten,
  so the content keeps its place and its errors their positions. It is then a value its site
  shows like any other, so the tags follow what they read with nothing special in later stages.
  A component that shows a `<head>` is never compiled as a leaf program
  (`optimize/row-lists.ts`, `showsHead`): a leaf has no entity, so its block would take its
  caller's depth and lose to the caller's own `<head>`.
- **Runtime** (`runtime/src/head.ts`): the value's program builds the tags in a holder off the
  page and puts nothing where `<head>` was (the site keeps only its own anchor comment). After each
  block mounts, updates or goes away, the head is worked out again. Tags are keyed: `title`,
  `meta[name]`, `meta[property]`, `link[rel=canonical]`. For each key the block of the deepest
  component wins (entity depth), and of two at one depth the later one; other tags all show. In a
  browser the winners are copied into `document.head`, marked `data-aw-head`. `index.html`'s tag
  for a key a block sets is set aside, a comment keeping its place, and comes back when no block
  sets that key. Once no block is left, the next one reads the head afresh (after hot replacement,
  or another app in the runtime). A renderer whose document has no head, such as a native desktop
  window, gives the application a head target (`setHeadTarget`): after each change the winners go
  to it as plain data (`HeadTag`: key, tag, attributes, text), and an empty list once no block is
  left, so the renderer can go back to its own default. The Lynx experiment shows the title as the
  window's title (`wiki7/lynx.md`). A renderer that keeps a page mounted behind another takes that
  page's blocks out while it waits, and brings them back with it (`setHeadAside`).
- **Server** (`server/src/page-head.ts`, `session.ts`'s `pageHead`): after the first render the
  session reads the winners (`serverPageHead`), and the handler writes them before `</head>`, in
  both deliveries. Streaming waits only for that first render, which runs at once after
  preparation, so `$routed` data is in the title. The template's tag for a key the page sets is
  moved into a `<template data-aw-head-original>`, which the browser reads back as `index.html`'s
  originals, and the tags the server wrote are dropped there for the blocks' own copies. A block's
  tags are read from its view (`server/src/view.ts`, `ViewNode.elements`), printed rows included
  in a render that writes no numbers: a static `<title>` is printed, not mounted.
- **JSX+** (`jsx-plus/src/styles/scopes/markers.ts`): no scope attribute on `title`, `meta` or
  `link`. Head tags are never shown, so no style applies to them, and in a `<head>` block they
  are copied into the document head. `inspectMarkup` reports each element's tag for this.

## Rules

- `<head>` takes no attributes.
- It holds `title`, `meta` and `link` elements, window menus, and expressions (an `if` around a
  tag). Another element stops the build with a message that also catches `<head>` written for
  `<header>`. Text other than whitespace stops it too.
- One `<title>` per `<head>`.
- A window menu is `<menu label>` holding `<menuitem label>` items and nested `<menu label>`
  submenus. An item takes `shortcut` (an accelerator such as `CmdOrCtrl+N`), `disabled` and
  `onSelect`, and holds nothing: its label is its words. A missing label (AW-H004), another
  element in a menu, or content in an item (AW-H005) stops the build.

## Window menus

A window menu is not a head tag. The runtime leaves it out of the tags it works out, so a
browser's `document.head` and a server's page never get it. A head target receives the menus
through `showMenus` (`HeadMenu`: kind, label, entries; `HeadMenuItem`: kind, id, label,
shortcut, disabled) at the same times as the tags, and an empty list once none is left.

- Menus of the same label combine, in the order blocks are worked out (shallowest first, then
  the earlier one), so a layout's File menu and a page's File items show as one menu. Submenus
  combine the same way inside it.
- Each item element keeps one id while it lives. The renderer reports a chosen item with
  `selectHeadMenuItem(id)`, inside the application's runtime: it fires `select` on the item's
  element, which runs the compiled `onSelect`. A disabled item, or an id no menu shows any
  longer, runs nothing and returns false.
- The universal built-ins `Menu` and `MenuItem` compile to these elements (`wiki7/elements.md`).
  The Lynx desktop host shows them in the window's menu bar (`wiki7/lynx.md`).

## Limits

- What a block reads after the first render, such as data that settles while the page streams,
  reaches the browser's head when it arrives, not the HTML the server sent.
- A bare `<title>` outside `<head>` is an ordinary element, shown where it is written.

## Cases

- `src/features/head/head.test.ts`: tags reach the head and follow what they read; the deepest
  component wins and what it covered comes back; the head is read afresh after every block is
  gone; a module with no `<head>` is unchanged; `headValue` comes from the build's runtime
  module; a server render reads a stateless page's tags and its static layout's; a document with
  no head gives the winners, their updates and finally an empty list to the head target; a head
  target gets the window menus combined by label, a reactive `disabled`, and a chosen item runs
  its `onSelect`; a browser's head and a server's page leave menus out; the compile errors.
- `server/tests/page-head.test.ts`: the template's overridden tags are kept, others left alone,
  meta matched by whole value.
- `vite/tests/next-plugin.test.ts`: a dev server sends the page's title in its HTML.
- `jsx-plus/tests/style-scopes.test.ts`: head tags get no scope attribute.
