# Prototype plan

The same apps build for Chromium and Lynxtron: a counter and a todo app. Both
targets cover independent instances, disabled controls, a conditional
remount, text input, a keyed list that reorders, component `<style>` blocks
and the page head. A separate browser fixture covers HTML and SVG
compatibility. Mobile verification is pending.

## 1. Check the authoring experience

- [x] Opt in using the existing source-language setting. Modules without built-ins retain their normalized output.
- [x] In one web fixture, use `<View>` and `<Text>` alongside SVG `<view>` and
  `<text>`. Verify that the SVG nodes retain their namespace and types.
- [x] Check name resolution and the survival of `new Text("Map")` in generated source.
- [x] Type-check the generated TSX. A mistaken `disabled="false"` reports a type error.
- [x] Connect the opt-in mapper. Check authored prop diagnostics, attribute completion, and the props of an imported `Text`.
- [ ] Offer completion for partially typed built-in names.
- [x] Keep Lynx tooling outside the Auwla workspace. Its fixture reuses
  Auwla's runtime for state and writes.
- [x] Style the built-ins with component `<style>` blocks and `class`, scoped
  as Auwla scopes elements ([elements.md](elements.md#styling)).

## 2. Run the same counter on two renderers

Both builds use the same [app fixture](../packages/universal/tests/fixtures/counter/App.auwla).
The web build checks click input. The Lynx smoke test delivers each tap to
the compiled handler the way Lynx does.

| Action | Expected result |
| --- | --- |
| Mount twice | Both counters show 0 and 0. |
| Activate the first counter once | Its labels show 1 and 2. The second counter stays at 0 and 0. |
| Activate twice more | The first counter shows 3 and 6 and becomes disabled. |
| Attempt another activation | Both labels stay unchanged. |
| Activate the second counter, then toggle the first off | The first leaves the tree. The second keeps its view and shows 1 and 2. |
| Toggle the first counter back on | It starts at 0 and 0. One activation increments it once. |

A separate check delivers a late tap to a removed Lynx view, which ignores it.

## 3. Run a real app on two renderers

Both builds use the same [todo app](../packages/universal/tests/fixtures/todo/App.auwla).
The web test types, clicks and reads computed styles in Chromium. The Lynx
smoke test delivers each keystroke, Enter and tap the way Lynx does, and
reads Lynx's own elements ([lynx.md](lynx.md#what-the-experiment-verifies)).

| Action | Expected result |
| --- | --- |
| Open the app | Open tasks first, then finished ones. The title reads `2 left · Todos`. |
| Type a task | Add becomes enabled. |
| Press Enter | The task joins the open tasks, the input empties and the title reads `3 left`. |
| Finish a task | Its row moves below the open tasks as the same element, styled as finished. |
| Choose Done, then Active | Each shows only its tasks; the chosen filter is filled. |
| Delete a task, then clear finished ones | Their rows leave; Clear finished becomes disabled. |
| Choose Done with nothing finished | The empty message shows. |
| Start the app again | The saved tasks show, and a new task's id follows the saved ones. The web test reloads the page; the desktop test opens a second window from the host's file. |

The [travel list](../packages/universal/tests/fixtures/places/App.auwla) adds
pictures and window menus. The web test checks that its pictures load and fill
their boxes, that the menus stay out of the page's head, and that a reload
keeps the places. The Lynx smoke test checks the inlined pictures and the
progress bar's inline width, then clicks items in the native menu bar and
reads the app after each ([lynx.md](lynx.md#what-the-experiment-verifies)).

## 4. Give the native target the web's platform

Auwla's router and data layer are written for a browser: `fetch`, `URL`,
`AbortController`, streams. Lynx's main thread has none of them.

- [x] Add the web platform to the main thread, with `fetch` over the
  background thread to the host's network, streaming each body
  ([lynx.md](lynx.md#network)). Its own `URL` and built-ins, written from
  their standards, and the network only in the bundles of apps with a
  server: about 51 kB in every bundle, and about 40 kB more for the
  network.
- [x] Routing with a memory history, and links between pages: Auwla's own
  `<a route-to>` ([lynx.md](lynx.md#routing)).
- [x] Server functions and live data against a real Auwla server, live data
  over a `WebSocket` as in a browser
  ([lynx.md](lynx.md#data-and-server-functions)). Cookies are still missing
  on the native page, and WebSocket server functions are unchecked there.
- [x] A full-stack example, Huddle, checked in a browser and on the desktop
  against its server. On a phone, its first try showed Lynx holding back a
  streamed live response; live data now goes over Lynx's WebSocket there,
  which is still to be tried on the phone.

## 5. Verify host support separately

Record the OS, host version and observed results for each run. A successful
desktop test leaves Android and iOS unverified. Exercise at least one mobile
host and one desktop host before claiming support for both. Use those results
to decide which input, focus and scrolling behavior to explore next.

Verify keyboard activation and accessible names where supported. Compare
existing HTML and SVG output before and after enabling the prototype.
