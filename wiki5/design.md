# SSR renderer: compiled server views

The design for the `ssr-renderer` branch, accepted by the user on 2026-12-11 ("do it u are in
charge"). The order of work is in `plan.md`.

## The problem, measured

The 1,000-row table from the external benchmark (same `data.js`, same `App.auwla`), Node 26, this
machine:

| Renderer | renders/s | p50 |
| --- | ---: | ---: |
| Auwla today, `markers: true` | 72 | 11.5 ms |
| Hand-written string writer, byte-identical marked HTML | 2,499 | 0.31 ms |

The hand-written writer (`bench/ssr/dist/user-table/out/ideal.js`, ignored) builds the same values
array per row as the compiled `_evaluate`, then concatenates strings. Its output equals today's
marked HTML byte for byte, hydration markers included. On the benchmark host, Vue was 0.28 ms and
Svelte 0.29 ms.

Where today's 11.5 ms goes (`split.mjs`, same folder):

| Phase | Share | What it does |
| --- | ---: | --- |
| mount | 58% | template `cloneNode` of ~10 string nodes per row, one attribute `Map` per element with attributes, value slots, a WeakMap entry per text site (`childSlot`'s `siteScopes`), creation ids in a WeakMap |
| serialize | 33% | walking the node graph and concatenating per element |
| dispose | 10% | unlinking what mount built |

About 20–40% of the CPU is garbage collection of that node graph. Tuning the string DOM can't
remove the graph, so it tops out around 2× (the old compiler's `ssrWriter` experiment measured
~2×, `bench/ssr/RESULTS.md`).

## Why the server can build no DOM at all

On the server, `effects` and `refs` are `'disabled'` (`server/src/session.ts`), there is no
`document`, and nothing authored ever receives a node. The server's DOM is only an output
artifact: we build a tree in order to print it. All the server needs is **the HTML a browser render
of the same program would produce, with the same creation numbers**.

## The design

**The compiler prints each component's plan twice: the DOM program for the browser (unchanged),
and a server program, in the server build only.** One server path, with no string DOM and no
fallback.

1. **Shared: everything but the view.** Setup, state, versions, derived memos, sources and
   readiness, `_update`, the evaluation of every site (`_evaluate`): the same emitters print the
   same code into both programs. Settlement stays reactive as today. Data arriving runs the dirty
   `_update`s, so what the server prints is still what the browser's program shows, by the same
   code.
2. **Different: what a site does with its value.** In the DOM program a site writes to a node
   (`setClassAttribute`, `childSlot`). In the server program it stores the value in its view
   record. The template becomes string constants at compile time: static markup, attributes and
   classes pre-escaped. A writer function interleaves them with the sites' values:

   ```js
   // server program for the table row (sketch)
   const _rowView = _SV.view(function _write(v) {
     return '<tr' + _SV.cls(v[1]) + '><td class="col-md-1">' + _SV.text(v[2]) +
       '</td><td class="col-md-4"><a>' + _SV.text(v[3]) + '</a></td><td class="col-md-1">…</td></tr>';
   });
   ```

   An update during settlement replaces the record's values. The writer reads them when the page
   is written.
3. **Regions are view records too.** Value slots, component values, conditionals, `Group`
   pending UI and lists keep their reconciliation semantics, over records rather than nodes. A
   keyed list keeps one instance per key, so a row component's state survives a reorder during
   settlement as in the browser. A row with no state is just its values array.
4. **Creation numbers come from the same code.** The server program calls the same `Creations`
   numbering (`next`, `reserveCreationScope`, `buildInScope`) at the points where the DOM program
   creates. That is one numbering implementation, not a second one computed at write time. Ids
   live in a field of the record, not a WeakMap.
5. **One place for element semantics.** What HTML a property write leaves (`value`, `checked`,
   `selected`, a `select`'s value selecting its option, `textarea`, style objects, reflected
   booleans, `innerHTML`, raw `script`/`style` text, void tags, SVG name case, attribute-name
   validation, the form submit guard) moves from `StringElement` into server runtime helpers. A
   static case is folded at compile time. Spreads, dynamic string tags and unknown props use one
   generic element writer, and `string-document.test.ts` transfers to it.
6. **Streaming writes regions, not ranges.** Each streamable region (`aw:g`, `aw:c`, `aw:l`) is a
   record with a dirty flag. After a settlement, the changed ones are written again. This replaces
   scanning comment ranges and comparing their re-serialized HTML (`stream-regions.ts`).

**What goes:** `string-document.ts`, the server's `numberedDocument`, `htmlWriter` and
`StringHtmlChunk`. The client bundle is unchanged: the server program exists only in server builds.

## Correctness: how drift is ruled out

The browser program and the server program print the same plan with the same setup code. Only the
view differs, and three gates check the view:

1. **Delivered mode, every case** (`wiki/compiler/testing.md`, mode 5): each compiler case renders
   on the server, the browser adopts it and every step must match the reference. Add: **adoption
   reports no mismatch** (`onHydrateError` never called). A writer that disagrees with the DOM
   program, even by one node, fails the case.
2. **Byte-identical against today's renderer while migrating.** Every case, the root SSR tests,
   `packages/server/tests` and `examples/stress-lab/ssr.test.ts` compare the new HTML to the string
   DOM's, with and without markers. The string DOM is deleted once they all match, so no second
   path remains.
3. **The existing server suites**: settlement modes, timeouts, deadlines, request isolation,
   streaming, forms, live, and the Vite built tests.

## Alternatives rejected

- **Faster string DOM** (copy-on-write attributes, no WeakMaps, lazy template subtrees). One path,
  but the node graph stays: about 2× at best, against the 35× gap.
- **Leaf writer plus DOM fallback.** Two server paths that can drift, and a page's speed depends on
  which path each part takes. Rejected by you.
- **Render twice: once to start requests, then again after settlement.** Doubles setup, and its
  semantics differ from the browser's reactive first render with the same data.

## Risks

- **Coverage.** Every site kind needs its server printing: text, attributes, class, style, props,
  spreads, dynamic tags, refs (none), handlers (none), stored JSX, component values, lists, row
  lists, conditionals, sources and `Group`, routes and outlets, head, page content, `$id`,
  transitions. The delivered-mode suite covers them case by case.
- **Runtime code that creates nodes on the server**: content regions, head, router outlets,
  transitions, `leave`. Each moves to records. This needs an audit, as slice 1.
- **Server bundle size** grows by one view printing per component. It's server-side only, and is
  reported in the build report.

## Order of work

0. Bench: commit the external harness as an Auwla scenario with an HTML equality gate, plus the
   byte-identical oracle harness.
1. Audit every node creation reachable on the server (runtime, router, server, data).
2. Server runtime core: view records, escaping and element semantics (port and extend
   `string-document.test.ts`), the writer with markers, numbering fields.
3. Compiler: the server view emitter for templates and primitive sites, at a component root.
   Gate: simple cases byte-identical.
4. Child slots: render values, component values, arrays, keyed and row lists, conditionals,
   sources and `Group`.
5. Session: `render`, `renderToString` and streaming on views. Settlement updates, streamed
   regions from records.
6. Router, pages, head, content regions, forms, ids, transitions.
7. Delete the string DOM. Run all suites and the bench. Record times for the VM.

Target: the table at no more than 0.5 ms here (lower bound 0.31 ms), with no case slower than today.
