# Auwla website redesign

Start with [AGENTS.md](../AGENTS.md) and the [site commands](../website-v2/README.md).
The redesign is on `website-redesign`, based on the supplied checkout at
`b1090740` on main. The performance work stays on `ui-bench` at `24542089`.

## What visitors can try

The first screen pairs a plain-language promise with an orange trefoil.
Drag to rotate it, or click to send a pulse through the weave. Keyboard
controls are the arrow keys, Enter and Home. Scroll toward the live
examples and the strands form a code symbol, a lightning bolt for a
reactive update and finally the Auwla mark. Scroll up to reverse the
sequence or choose a shape directly. Paused and reduced-motion visitors
can select each shape without animation.

Below it, [the examples](../website-v2/src/home/Examples.auwla) show a variable
and a derived value, text following a form field, and an array mutated with
`push`. Change one and watch the affected text light up. From there the page
links to the compiler model, nested routes and live reads. The reader
serves the existing Markdown guides, with search, a section outline,
code copying, and previous and next links.

The [Living Compiler](living-compiler.md) takes this one step further.
Follow the header or the link below the examples to edit a formula in
`/compiler`, inspect generated JS and see the dependency graph change.

## Organization and styling

The new site follows [Auwla styling](../docs-next/styling.md). The root
[App](../website-v2/src/App.auwla) owns the routes, header and footer.
Feature folders under [src](../website-v2/src/) own the rest.

- `home/` assembles the hero, sculpture, examples, features and install
  controls. The examples render files from `samples/`, which also contains
  the shared example style used by all three.
- `docs/` separates the persistent layout, article reader, checked guide
  links and search dialog. The outline and index share navigation styles.
- `living/` separates the route toolbar from the interactive workspace.
  Editor, graph, worker and preview lifecycle helpers live beside it.
- `shared/` contains the theme, reusable styles, site tools and icons.

Each component or family of components owns its Auwla `<style>` block.
Use `@use` for shared styles and viewport clauses for simple breakpoints.
For example, [the shared layout](../website-v2/src/shared/styles.auwla)
defines a responsive page width, and the hero and docs opt into it.
The [global theme](../website-v2/src/shared/theme.auwla) sets fonts,
colors, resets and Shiki token colors. Markdown, the CodeMirror editor,
the dynamic graph and the preview iframe need targeted global selectors
because the compiler does not create their inner elements. The sandbox
has its own document and styles.

## Decisions

- **Show the effect of a write.** The source panels come from the exact
  [sample files](../website-v2/src/samples/) compiled for the preview.
  A MutationObserver counts distinct text nodes changed in the sample
  subtree per delivery. It outlines their parent elements and announces
  the values through a status region. This measures text writes in these
  examples. It cannot measure all DOM operations or component executions.
  Clicking Reset remounts just the sample with a fresh observer.
- **Give the same color one job.** Orange marks a change, from the pulse
  in the knot to the text outlines. Geist sets the interface, italic
  Newsreader gives the headline a different rhythm, and system monospace
  keeps source familiar. The two Latin fonts are served locally. The
  default theme follows the system and a manual choice persists in a cookie.
- **Keep the drawing self-contained.** [Sculpture.auwla](../website-v2/src/home/Sculpture.auwla)
  owns play and pulse state. [knot.ts](../website-v2/src/home/knot.ts) receives
  those changes through canvas attributes. The Vite module glob leaves
  vertex buffer construction outside the reactive module graph. The
  renderer uploads 53,760 points once and draws a surface below the
  strands so the crossings remain legible. It caps pixel density at 2,
  draws at most about 30 frames per second and stops offscreen or in a
  hidden tab. Reduced motion starts paused. The server sends a static SVG
  for initial paint, disabled JavaScript, or an unavailable WebGL context.
- **Make the motion recognizable.** The hero leads straight into live
  examples. We removed the experimental counter overlay and four scroll
  chapters. [mark.ts](../website-v2/src/home/mark.ts) samples the two
  paths in [mark.svg](../website-v2/public/mark.svg) as horizontal spans,
  preserving the gap between the strokes and the notch in the A. Update
  those coordinates together if the artwork changes. [symbols.ts](../website-v2/src/home/symbols.ts)
  samples strokes across the code brackets, slash and bolt. The GPU
  interpolates each point through these positions. The symbols scale to
  the space between the header and shape controls without pinning the page.
  Separate thresholds prevent small trackpad reversals from changing forms.
  A manual choice holds until another threshold is crossed.
  The scroll listener only flags movement. The visible animation frame
  reads the canvas position and honors pause and reduced motion.
- **Keep the app independent.** The user plans to retire the original
  site if the redesign is accepted. No file in `website/` is required.
  The new app owns its renderer, search, type config, icons and styles.
  The documentation prebuild and search ranking were adapted from the
  original. Markdown and Shiki run at build time. The guides stay in
  [docs-next](../docs-next/README.md), and the grammar comes from JSX+.
  When retiring the old package, also remove its workspace entry and
  regenerate the lockfile.
- **Use the Cloudflare full-stack starter.** The project follows the
  [template](../packages/create-auwla/templates/runtime/cloudflare/) and
  [Workers guide](../docs-next/targets/cloudflare.md), including typed
  platform bindings and per-module server function imports. The
  starter's notes KV namespace is unnecessary for prebuilt guides.
  Auwla supplies ASSETS and AUWLA_LIVE. No production domain is attached.

## Cloudflare workspace detail

The root still pins Cloudflare's Vite plugin v1 for other projects. In
this workspace, Node resolves the symlinked Auwla adapter's optional peer
from the adapter directory. That selects v1 and causes AW-P010 with
`cloudflare.config.ts`. [vite.config.ts](../website-v2/vite.config.ts)
selects the app's v2 plugin for that one import and immediately removes
the resolution hook. The starter versions are `@cloudflare/vite-plugin`
`2.0.0-rc.10` and `cf` `1.0.0-rc.7`. Remove this workspace workaround
when the root uses the same peer. The Auwla adapter still owns the build.

## Research

The original homepage establishes the counter, preview status, install
command and documentation paths. [How it works](../docs-next/how-it-works.md)
and [the compiler rules](../wiki/rules.md) explain why the demo should
distinguish a write, its derived values and the DOM nodes that change.
For navigation and first-run cues, I looked at [Svelte](https://svelte.dev/),
[Astro](https://astro.build/) and [Vite](https://vite.dev/). The design
brings examples onto the page and puts a copyable command beside the guide.

## Guide navigation

Internal page links use Auwla's checked `route-to`. The guide link component
splits a section hash from its path and targets either `/docs` or `/docs/*`.
External links, the skip link and HTML emitted by Markdown retain native
anchors. Auwla also handles local links in that rendered HTML.

The persistent `Docs` layout owns the sidebar. Only the article and its
outline belong to the nested `Reader` routes. Each loader caches its data
in `routeState` for the open document. A plain guide click opens at the
top on navigation completion. Its scroll policy preserves that position
so a later restore cannot move the article again. Heading links, browser
history and refreshes keep the router's default behavior.

On `ba6a6a1a`, switching from Getting started at 1,400 pixels to Middleware
replaced the sidebar, reset its scroll offset and showed the next guide
at 1,285 pixels before reaching zero. The production browser test now
checks the first incoming frame and the identity and offset of the sidebar,
then follows Back, a section link and a mobile menu selection.

## Reading code on phones

Keep each source line intact on phones. The reader, homepage examples
and Living Compiler use narrower gutters and a shared `--mobile-code-size`
that scales from 12 to 14 pixels at the default text size. Long lines
scroll within the code area. Filenames in the header can break after
a directory slash.

Previous and Next use the same `GuideLink` routes as the sidebar. Each
link includes a direction, arrow and full guide title. The links stack
through 560 pixels and share a row above that width.

The production browser check verifies unwrapped lines, smaller type,
local scrolling and both guide links. In Edge at 375 pixels, the 42- and
49-character examples on Getting started now fit at 12px. Eight longer
snippets still scroll horizontally.

## Initial verification on 2026-12-14

- Generated a fresh full-stack Cloudflare starter from the repository CLI
  and compared config, commands, versions, server imports and bindings.
- Ran `cf-typegen`, the package's `bun check`, the production build and
  `cf deploy --prebuilt --dry-run`. The homepage build report totals
  84,064 bytes of gzipped JavaScript and 4,899 bytes of gzipped CSS,
  excluding fonts and HTML. The Worker dry run reported 409.61 KiB gzip.
- Rebuilt and type-checked a separate staged copy with `docs-next/`,
  the framework packages and installed workspace dependencies available,
  with no sibling `website/` directory.
- Served the production output through `auwla start` in workerd.
  [smoke.mjs](../website-v2/smoke.mjs) passed on headless Edge, including
  source parity, update counts, reset, button identity, theme switching,
  keyboard interaction, reduced motion, search, 404 responses, the SVG
  fallback and widths from 320 to 1440 pixels. All 49 documentation URLs
  found on the overview returned server-rendered articles in a separate check.
- The shared JSX+ editor grammar triggers a Vite warning about a future
  native config loader. The current loader builds successfully. The
  package check uses the starter's TypeScript content mapper. Running
  `bun check -p website-v2` from the root bypasses it and cannot resolve
  `App.auwla`.

No public deployment, domain migration, physical-device testing, Firefox,
Safari or screen reader testing has been performed.
