# The compiler

It takes ordinary TypeScript and markup, and gives back JavaScript that updates only what changed. It is
`packages/compiler`. [rules.md](../rules.md) says what it must do; this folder says how it does it.

## Pipeline

```
source text
  → parse     core/parse                       pick the language (js, jsx, ts, tsx, auwla)
  → resolve   core/resolve                     a yuku Project: bindings, references, writes, captures, imports
  → graph     core/graph + features/*/classify one node for each binding, effect, handler and place in the markup
  → plan      core/plan  + features/*/plan     the render plan: regions and sites
  → optimize  optimize/*                       a general plan is swapped for a proven faster one
  → emit      core/emit  + features/*/dom|ssr  new AST → yuku prints it → code and source map
```

1. **The authored AST is never edited.** yuku's model describes the source, so an edit would make every later
   question wrong. Later stages build new nodes.
2. **Each stage takes the previous stage's result and returns its own.** There is no shared context that changes.
   Options are one read-only object.
3. **The order is written down.** `analysis/frontend.ts` has parse → resolve → graph, and `compile-program.ts` calls
   it and the other stages. [The read-only analysis](analysis.md) uses the same frontend and stops there.
4. **Facts are kept by yuku's `Binding` and `Reference` objects,** never by a name or by a node that may be copied.
5. **A feature uses `core/` only,** never another feature.
6. **What can't be proven becomes `Opaque`,** never an error.

## Folders

```
packages/compiler/src/
  index.ts            the public API
  compile-program.ts  orders the stages and collects each module's output
  pipeline.ts         adds delivery (static HTML) to the public API
  browser.ts          the compiler for a browser, for files in memory
  options.ts          the options of a compile
  jsx-types.ts        the types of markup and of $effect, $cleanup… (`@auwla/compiler/jsx`)
  jsx-runtime.ts      the same through `jsxImportSource`; types only, with jsx/dom-types.ts
  web-types.ts        types of web names that TypeScript's own lack
  core/               parse, resolve, graph, plan, emit
  features/           one folder for each concept
  optimize/           faster plans, each with the general one behind it
  link/               several modules compiled together
  project/            an app from its entries: files, rebuilding, Bun's plugin, packages
  server/             server functions, and an app's client and server builds
  analysis/           the read-only API for editors and JSX+
  check/              opens the pages of a finished app and says what to fix (`@auwla/compiler/check`)

packages/compiler/tests/
  reference/          the plain JavaScript reference renderer
  harness/            runs a case on the reference and on the compiler, and compares
  cases/              the cases, by page: <page>.test.ts
```

A feature has only the files of the stages it takes part in: `classify.ts` (graph), `plan.ts`, `dom.ts` and `ssr.ts`
(emit), with unit tests beside them. When one of them holds a second concept, that gets files of its own, named for it
and for the stage: `state/shared-plan.ts`, `sources/flow-dom.ts`. The stage files in `core/` put the features together.

`src/structure.test.ts` fails when a source file is on no page here, or a feature imports another.

## Pages

| Page | Covers |
| --- | --- |
| [core.md](core.md) | parse, resolve, graph, plan, emit, and messages |
| [output.md](output.md) | what compiled code looks like |
| [state-and-derived.md](state-and-derived.md) | state, derived values, and which is which |
| [handlers.md](handlers.md) | event handlers, writes, edits, and calls of code nobody compiled |
| [effects.md](effects.md), [refs.md](refs.md) | `$effect`, `$cleanup`, and refs |
| [conditionals-and-lists.md](conditionals-and-lists.md) | branches, lists, keys, and leaving |
| [components.md](components.md) | components, props, children and slots |
| [sources.md](sources.md) | `$fetch`, `$read`, server functions, and waiting for them |
| [routes.md](routes.md) | routes, links and `$routed` |
| [head.md](head.md) | `<head>` in a component |
| [optimize.md](optimize.md) | the faster plans |
| [linking.md](linking.md) | several modules, and packages |
| [project.md](project.md) | an app from its entries, hot updates, Vite, Bun and the command line |
| [check.md](check.md) | `auwla check`: opening a finished app's pages, and what to fix there |
| [server.md](server.md) | server functions, server pages, and the two builds of an app |
| [server-html.md](server-html.md) | how a page's HTML is written |
| [delivery.md](delivery.md) | pages without JavaScript, and taking over the server's HTML |
| [stale.md](stale.md) | development checks for values that are out of date |
| [analysis.md](analysis.md), [toolchain.md](toolchain.md) | the read-only API, and the tools we build on |
| [testing.md](testing.md) | how it is tested |
