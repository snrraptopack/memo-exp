# Living Compiler

The goal of [the walkthrough](../website-v2/src/living/Living.auwla) is
to answer one question. Which parts of the UI follow a write to an ordinary
JavaScript variable? Each example is a small, editable project that
compiles and runs in the browser.

## Editing projects

Use **File** to add a blank `.auwla`, `.ts`, `.tsx`, `.js` or `.jsx` file.
Folder paths such as `ui/Badge.auwla` work with relative imports.
**Component** creates a named export. Entering `Badge` creates a styled
`Badge.auwla`, or enter `Badge.tsx` or `Badge.jsx` for JSX. The editor
imports and places it in an unchanged starter. Once App has been edited,
the new file shows a commented import and usage instead.

File tabs switch between independent CodeMirror states, including selections
and undo history. Generated JS follows the selected file. Ctrl/Command + F
opens find and replace. Ctrl + Space opens completions. The editor uses
TypeScript and JSX highlighting for Auwla files. The browser compiler
handles their actual grammar, diagnostics and scoped styles on Run.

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
| Editor including file tabs | 594 × 428 | 745 × 679 |
| Dependencies | 619 × 265 | 739 × 356 |
| Live preview | 619 × 172 | 739 × 262 |
| Page height | 1010 | 844 |

Drag either [divider](../website-v2/src/living/resize.ts) or focus it and
use the arrow keys. Home and End go to the limits. Enter or a double-click
restores its default position. Each pane can expand to fill the workspace.
Changing the layout keeps the editor, running iframe and graph mounted.

At 840 pixels wide and below, Source, Generated JS and Results share the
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
- **Threshold** imports `Score.auwla` from `App.auwla`. It starts two
  points short of the goal. The first click
  changes just the score. The second click also changes the condition
  and the label. This is why the dependency lines and the update
  highlights come from separate sources.

## Where the data comes from

The [worker](../website-v2/src/living/compiler.worker.ts) calls
`compileModules` and then `inspectModules` from `@auwla/compiler/browser`.
The browser entry exposes the existing [analysis](../packages/compiler/src/analysis/index.ts).
Analysis runs the frontend again on success. It returns binding IDs,
kinds and dependencies. The diagram includes component-owned computations
from every module. A node can open the owning file when the declaration
lies in the unchanged prefix shared by the authored and analyzed source.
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
content policy and a private message channel. The worker maps local imports
using [mapBrowserImports](../wiki/compiler/toolchain.md#browser-compiler).
The frame creates blob URLs for the modules and their CSS companions,
and adds the client runtime to its import map. No snippets go to a compile
server or into a URL. Switching examples keeps drafts in memory until the
user leaves or reloads the page. Returning to an edited project requires
Run. Reset restores the selected starter. The workspace can run all projects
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

The browser smoke test goes offline before creating `ui/Card.auwla` and
`steps.ts`. It checks component clicks, scoped CSS, a relative import,
file-specific generated code and graph navigation. It also exercises
undo after an error in another file, switching to Cart and Threshold,
draft restoration and component deletion. The original worker stays
alive until navigation to the docs.

The production build places the browser compiler and editor with preview
runtime in static assets. The server Worker bundle excludes both.
