# Page head and navigation loading: agreed design

Agreed in conversation on 2026-11-19. Built on 2026-11-20: the compiler's `wiki/compiler/head.md`
and `wiki/compiler/routes.md`, the router's README. The open questions were settled as: `<head>`
only (a bare `<title>` is an ordinary element), and a head that reads data settling after the
first render updates in the browser when it arrives, with no compile error. Local proposal, not
part of the wiki.

## 1. Page title and meta

A `<head>` element inside any component. Its contents go into the document head while that
component is on the page.

```tsx
function AnalysisPage() {
  const page = $routed(async ({ params }) => loadAnalysis(params.id));
  return (
    <section>
      <head>
        <title>"{page.title} · Desk"</title>
        <meta name="description" content="…" />
      </head>
      …
    </section>
  );
}
```

**Merging with `index.html`.** `index.html` stays the base: everything in it stays (charset,
viewport, fonts, scripts). A component's `<head>` appends. Only `<title>`, and a `<meta>` with the
same `name` or `property`, are replaced, and only while the component is on the page. Leaving it
restores `index.html`'s values, so its `<title>` is the fallback for pages that set none.

**Rules.**

- The innermost route wins for `<title>`; a layout's `<head>` sets a default a page overrides.
- Meta tags are keyed by `name` / `property`: a page's `og:title` replaces the layout's.
- Values update like any markup (`"{page.title} · Desk"`).
- Compile errors: anything but `title`, `meta`, `link` inside `<head>` (also catches `<head>`
  written for `<header>`); two `<title>` in one `<head>`.

**Building it.**

- Compiler: marks `<head>` content as head output, not part of the component's DOM.
- Server: writes the collected tags before `</head>`, where `withRouteStyles`
  (`packages/server/src/route-styles.ts`) already puts a lazy route's stylesheets. `$routed`
  data is ready before the render, so titles that read it are in the HTML crawlers and link
  previews see.
- Browser: navigation updates `document.title` and the managed tags; hydration adopts the
  server's tags, marked to tell them from `index.html`'s.

**Open.**

- Bare `<title>` without `<head>`: also allowed, or `<head>` only?
- Streaming: a head that reads data from a part streamed after the head is sent. Proposed: a
  compile error naming the value, rather than delaying the page.

## 2. Navigation loading

Two levels.

**CSS only, nothing to write.** The framework sets attributes, never classes (`class` belongs to
the author, and the runtime rewrites it when a component's classes change):

- `aria-busy="true"` on the link being followed, while its page loads.
- `aria-current="page"` on every `route-to` link matching the current page (removes the
  `currentPage()` helpers in Triaxis's `DeskHeader` and `MemberHeader`).
- `data-navigating` on `<html>` while any navigation loads:
  `html[data-navigating] main { opacity: .7; transition: opacity .2s .15s; }`.
  To verify first: a component's scoped `<style>` keeps `html[…]` global and scopes the rest
  (`main`, `.board`) correctly.

**Markup, when CSS is not enough.** On the `route` object:

- `route.pending`: true from when a navigation starts waiting (a `$routed` loader, a lazy
  route's chunk) until it shows or is cancelled. Never set by a navigation with nothing to wait
  for, by query or hash changes, or on the server.
- `route.next`: the location being loaded (`pathname`, `params`, `href`), or `null`.

**Building it.** The router already has the state: a navigation result's `'preparing'` status
with its `finished` promise (`packages/router/src/runtime.ts`). Publish `pending` / `next`
through `route-reads.ts` as `pathname` is; set the attributes from the same place.

## Order

1. Navigation loading (router only): router unit tests, then Triaxis's headers.
2. Head: compiler cases for rules and errors, a server render test, a router test for the title
   across navigation and back, then real titles on every Triaxis page.
