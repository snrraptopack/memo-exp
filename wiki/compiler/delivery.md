# Delivery

A page that can't change is plain HTML, with no JavaScript at all. And where a server sent the page, the browser takes it
over: its nodes stay.

**Folder:** `features/delivery/`.

## Files

| File | What it has |
| --- | --- |
| `index.ts` | `planInitialRender`: finds the root, runs it, and decides |
| `run.ts` | Runs compiled modules while building, in a closed world, on the server's view of a page |
| `html-shape.ts` | Whether an HTML parser would make the same tree of the text |
| `core/parse/module-function.ts` | A module as the body of a function, to run it at once |
| `runtime/src/adoption.ts` | Lets the first render take the nodes that are there |
| `runtime/src/place-nodes.ts` | Puts nodes in the page |
| `runtime/src/in-place.ts` | Leaves a server's nodes where they are while the program takes them |
| `packages/server/src/creation-numbers.ts` | Writes the numbers in the HTML |
| `packages/server/src/stream-regions.ts` | Which parts of a page to send again as its data arrives |
| `packages/server/src/submit-guard.ts` | Forms that wait for their script |

## Pages without JavaScript

The compiler runs the program while it builds and looks at what it shows. It is the server's build of the program, so there
is no second idea of what lists or attributes do.

1. **A closed world.** A module sees the runtime, the other compiled modules, and globals that always answer the same:
   `Math` without `random`, `JSON`, `Object`, `Map` and so on (`STABLE_GLOBALS`, `optimize/effects.ts`). `Date`, `window`,
   `fetch` or a package stop the run when something touches them. In a handler they are no obstacle, as it doesn't run. A
   module that asks for such a name without using it (`typeof window`) is not run at all.
2. **Run it.** Helpers, `.filter().map()`, loops and early returns simply work.
3. **Decide.** The page is HTML alone if nothing can happen after it shows: no listener, no effect, no ref, no async
   function. If the run fails in any way, the browser gets the program.
4. **Check the shape.** A parser must make the same tree of the HTML.

The entry may import only the root and our own packages, as anything else runs code first. The run starts at the module the
entry imports the root from. The closed world is for always getting the same answer, not for safety: a project's code runs
in its build anyway.

The decision is for a whole page. One part that can change brings the program for all of it.

## Adopting existing nodes

The browser's program makes its nodes in the same order as the server's did. So both count.

1. **Count.** Each node a program makes (a clone, a text, a comment) gets a number. Each region numbers what is in it by
   itself: a branch `Nb0:0`, a row `Nr3:…`, a value `Nv:…`. So a branch that the server shows later has the numbers that the
   browser gives it at once.
2. **Write them.** The server puts `<!--[N-->` before node N, and `<!--[N/-->` for one that HTML can't hold, such as an empty
   text. A page sent whole has a shorter form ([server-html.md](server-html.md#the-numbers-in-the-html)).
3. **Collect them.** Before the program runs, each numbered node is found and kept. It stays where it is in the page, so
   nothing is laid out or painted again. A `<tbody>` that the parser added is taken away; one that the program made is
   marked `<!--[N^-->`.
4. **Run an ordinary first render.** Where it would make node N, it takes the one that is there, if it fits: texts and
   attributes are set to the template's, and what is extra goes. Then the program writes its values as ever.

Compiled code walks a template by `firstChild` and `nextSibling`, and content of another number may stand between two of its
nodes. Until the next node is made, `nextSibling` of a template node passes over such content (`linkTo`, `adoption.ts`).

**Nodes stay in the page** (`in-place.ts`). What puts nodes in the page (`placeNodes`) leaves those that are already in
their place, and brings the new anchors to them. Many programs show content in a fragment first, and their caller puts the
fragment in the page. A server's content doesn't go into it: what the fragment holds comes to the content, and from then on
the fragment stands for that stretch of the page, which two comments mark. Who asks for its nodes (`rootNodes`) gets that
stretch, and the comments go; who only looks at them, as hot replacement does, asks `look`. A node that left and came back would be laid out and painted again, and a browser would count
text that showed long ago as shown only now.

At the end, a stretch nobody asked for leaves the page, as content does that waits for a request the browser makes again. So
does what a program took and never placed, as when a component throws half way and `error` shows instead.

What an `innerHTML` property wrote is compared as HTML and stays when it is the same (`setInnerHtml`,
`runtime/src/adoption-bridge.ts`), so an article is not parsed twice. Content that no property asks for goes at the end.

So the page is always what the browser would have made. Where the two differ, a node is made new and one of the server's is
dropped. There is no other way back. `onHydrateError` hears of it once: `'region'` for a node that didn't fit, `'root'` when
there are no numbers and everything is made new.

**Nothing the person did is lost.** What they typed, ticked or chose before the program ran is put back and reported as
`input` or `change`, so that handlers hear it. Focus, scrolling, playing media and running CSS animations are put back where
a node had to leave the page for a moment, which happens within one task, so the browser paints nothing meanwhile. An iframe
in such a part loads again; no script can prevent that.

**A form whose handler is not there yet** is sent with `method="dialog"`, with which a submit does nothing. It gets its own
method back with its handler. A form with an `action` works by itself and is left alone.

## Parts that arrive later

When a page streams, its parts are its numbered elements. After each answer, one whose own HTML changed is sent again in a
`<template data-aw-region="[N">`, and a small script puts it in place. It has the same numbers, so it is taken over like the
rest. SVG is sent inside an `<svg>`, or the parser would read it as HTML. A change outside every numbered element is not
sent: its data is, and the browser shows it.

### How it is tested

Each case of `tests/cases` also runs as `delivered`: it starts from the HTML of the build, takes it over, and every step must
match the reference. `tests/delivery/adopt.test.ts` has what is special: nodes that stay, what was typed, tables, and a page
that differs. `bench/package-size` says how much JavaScript a page gets.
