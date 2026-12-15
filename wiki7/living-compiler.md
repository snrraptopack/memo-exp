# Living Compiler

The goal of [the walkthrough](../website-v2/src/living/Living.auwla) is
to answer one question. Which parts of the UI follow a write to an ordinary
JavaScript variable? This is a focused exercise in one App.tsx file.
The broader playground, project sharing and multiple files are deferred.

## Workspace layout

The original article layout capped the compiler at 1,216 pixels wide.
At the user's 1489 × 844 viewport the page was 1,010 pixels tall, and
scrolling to the example put the lesson picker under the sticky header.
Using the [Svelte playground](https://svelte.dev/playground/hello-world)
as a reference for a dedicated workspace, we moved example selection,
navigation and theme controls into a single toolbar. The editor and
results share the remaining area above a slim status strip.

| Measured area at 1489 × 844 | Previous | Current |
| --- | --- | --- |
| Editor | 594 × 428 | 745 × 679 |
| Dependencies | 619 × 265 | 739 × 356 |
| Live preview | 619 × 172 | 739 × 262 |
| Page height | 1010 | 844 |

Drag either [divider](../website-v2/src/living/resize.ts) or focus it and
use the arrow keys. Home and End go to the limits. Enter or a double-click
restores its default position. Each pane can expand to fill the workspace.
Changing the layout keeps the editor, running iframe and graph mounted.

At 840 pixels wide and below, App.tsx, Generated JS and Results share the
available width. Run opens Results and errors return to source. Selecting
a node restores the editor before focusing its declaration on the next
frame. The production smoke test checks this on a 320-pixel viewport,
along with desktop resizing, expansion, running state and page overflow.

## Try it

- **Counter** splits a write along two paths and joins them in a total.
  Select a node to jump to the declaration. Change `count * 2` to
  `count * 3`, run it, then compare the two paths. Generated JS shows
  the actual module that runs in the frame.
- **Cart** starts with two books. Adding one triggers a discount. The
  unit price is a constant and stays put.
- **Threshold** starts two points short of the goal. The first click
  changes just the score. The second click also changes the condition
  and the label. This is why the dependency lines and the update
  highlights come from separate sources.

## Where the data comes from

The [worker](../website-v2/src/living/compiler.worker.ts) calls
`compileModules` and then `inspectModules` from `@auwla/compiler/browser`.
The browser entry exposes the existing [analysis](../packages/compiler/src/analysis/index.ts).
Analysis runs the frontend again on success. It returns binding IDs,
kinds and dependencies. The diagram includes component-owned computations
and uses declaration offsets only when analysis reports input coordinates.
The mobile layout transposes the same nodes and paths.

The [preview](../website-v2/src/living/preview.html.txt) mounts the emitted
module with the locally bundled Auwla client runtime. The values on the
diagram come from `output` elements whose IDs match the names in the
examples. A MutationObserver counts distinct outputs touched by text
or child-list changes per delivery. The orange pulse travels along a line
when both endpoints have a reported change. Its timing illustrates the
graph and does not measure execution order or compiler optimizations.
Shadowed names, repeated output IDs and arbitrary UI trees are outside
this convention.

## Limits and lifecycle

The server renders the heading, controls and source. The route loads
the [editor and host](../website-v2/src/living/host.ts) in the browser.
The lazy import lives in a small uninstrumented loader so the server
build can drop it. Wrapping a module glob in a conditional in the Auwla
component caused the emitted browser code to call import.meta.glob
at runtime, which failed the production navigation check.

Only the bundled examples start automatically. Editing clears the
results until Run or Ctrl/Command + Enter. Each run gets a fresh
sandboxed frame with scripts enabled, an opaque origin, a restricted
content policy and a private message channel. Only the client runtime
is mapped for imports. No snippets go to a compile server or into a URL.
Switching examples discards the draft and resets the editor to the selected
source. The workspace stays mounted, so it can run all three bundled examples
offline once the compiler worker has loaded. Reloading the page or starting
a replacement worker after a timeout can require another download.

Revision numbers discard late results, including replies for an earlier
example. Leaving the walkthrough destroys
the editor, closes the channel and terminates the compiler worker.
A timeout covers compilation and first render while the parent is
responsive. A long synchronous loop in a preview can still hang a tab.
Do not add automatic execution of shared snippets without revisiting
isolation and resource limits.

## Verification

The browser compiler and analysis tests passed, including a comparison
between the worker snapshot and the analysis API. Both the compiler
and website package checks passed. The production Edge checks cover
navigation, generated JS, node selection, syntax error recovery, editing
the graph down to two nodes, reset, all three examples, and layouts
from 320 to 1440 pixels. The development check followed a Counter click
through to the updated total of 15. The dev server needs the frame as raw
text because it routes HTML files as pages. Vite prebundles the editor
dependencies for the lazy route.

The browser smoke test goes offline before switching to Cart and Threshold,
checks both previews, and verifies that the original worker stays alive until
navigation to the docs.

The production build places the browser compiler (3.39 MB uncompressed)
and editor with preview runtime (about 526 kB uncompressed) in static
assets. The server Worker bundle excludes both.
