# The stages

**Folders:** `core/`, `core/parse/`, `core/resolve/`, `core/graph/`, `core/plan/`, `core/emit/`, `core/assets/`

`core/` holds the stages and the types they share. What a concept means (state, a list, a ref) is in that
concept's folder under `features/`, never here.

```
parse → resolve → graph → plan → (optimize) → emit → (link) → print
```

`compile-program.ts` runs them in that order. `analysis/` runs the first three and stops ([analysis](analysis.md)).
Two files serve every stage: `core/syntax.ts` (questions about syntax) and `core/diagnostics.ts` (errors, below).

## parse

Text in, a `ParsedModule` out.

| File | What it does |
| --- | --- |
| `index.ts` | `parseModule(path, source, languages)`: picks the language from the path, reports syntax errors at their place in the author's text |
| `languages.ts` | Source languages: see below |
| `built-in.ts`, `built-in-browser.ts` | `.auwla`, which is always known. In Node and Bun it loads at the first `.auwla` file; in the browser build it is a normal import |
| `lower-typescript.ts` | Turns `enum` and constructor parameter properties into JavaScript, as `tsc` does |
| `lower-namespace.ts` | Turns `namespace`, `import x = a.b`, `import x = require('m')` and `export =` into JavaScript, as `tsc` does |
| `module-function.ts` | Recognizes the functions of `node:module` in a file |
| `text-edits.ts` | Replaces spans of text and remembers where each part came from, for source maps |

The analyzer's model is a snapshot of one text, so the lowered text is parsed again. Positions are UTF-16
offsets, like JavaScript's own string indexes.

### Source languages

A source language is a way of writing that becomes TSX before the compiler reads it. `.auwla` is one, and it is
built in: every tool reads it with no import and no option. The `languages` option adds others; one given for
`.auwla` replaces the built-in one.

A `SourceLanguage` has its extensions and `toTsx(text, path)`. That returns the TSX and a map back to the
author's text, and throws an error with a place for a mistake. It reads no files. It may also return CSS, as
text or as a recipe (`SourceStylesheetRecipe`) that names the source files it needs. The compiler hands the
recipe those files' text, never runs them, and gives the module a companion file `<module>.css`
(`core/assets/stylesheets.ts`).

After that the module is an ordinary `.tsx` module that keeps its own path. Errors and source maps point at the
author's text (`authoredError`). An import without an extension also tries the language's extensions, after the
JavaScript and TypeScript ones.

### A namespace and `export =`

The result is what `tsc` gives, so nothing later needs to know about namespaces:

```ts
namespace A {                    // var A; (function (A) {
  export let count = 1;          //   A.count = 1;
  const local = 2;               //   const local = 2;
  export function read() {       //   function read() {
    return count + local;        //     return A.count + local;
  }                              //   } A.read = read;
}                                // })(A || (A = {}));
```

- An exported name becomes a property wherever it is visible, including later blocks of the same namespace. The
  analyzer's scopes say which uses those are, never the name alone.
- An exported function or class is read by its own name inside the block that declares it.
- A class, function or enum of the same name already declares it, so no `var` is added.
- The parameter takes the namespace's name, or `A_1` when something inside declares that name.
- A namespace with only types disappears. `import x = a.b` that only names a type does too.
- `import x = require('m')` is a default import when `m` has `export =`, and a namespace import when it doesn't.
- `export { x }`, `export default` and `import x = require()` inside a namespace are errors, as in `tsc`.

## resolve

One analyzer project for the whole build. It answers which binding a name means, across files. Nothing later
looks bindings up by name.

| File | What it does |
| --- | --- |
| `index.ts` | `resolve(parsed, options)` |
| `imports.ts` | Which module an import names: `resolveImport` first, then extensions and index files |
| `exports.ts` | What each module exports as a value ([linking](linking.md)) |
| `identifier-uses.ts` | The scope answers that lowering a namespace needs |
| `writes.ts` | Every place a binding may change: assignments, member writes, deletes, method calls, passing it to a call |
| `globals.ts` | Which host globals the program writes; the others are not inputs |
| `ambient.ts` | The functions that need no import (`$fetch`, `$read`, `$track`, `$forms`, `$effect`, `$cleanup`): adds the import, so they are found like any binding |
| `members.ts` | Whether reading a property may run code (a getter, a proxy) |
| `sealed.ts` | Reads of a private object literal that nobody writes; they run no code |
| `conversions.ts` | Which operators and conversions may run the author's code |
| `functions.ts` | A summary of each function: what it reads, writes and calls. Made in one pass over a module |
| `editing-functions.ts` | The language's functions that edit their first argument (`Object.assign`) |
| `edit-roots.ts` | Names that are only the start of an edit (`x.a = v`), which is not a read |
| `escapes.ts` | Functions that are stored, passed, returned or exported, so that code we can't see may call them |
| `mounts.ts` | Calls of `mount` and what they mount |
| `route-loads.ts` | The `import()` the compiler writes for a route's page |

A write also records when it happens. `body` is while the code that declares the binding runs; `later` is inside
a function of it. A callback that the body runs at once counts as `later` too: the graph does not guess.

## graph

One graph for the whole program. Its nodes are bindings; its edges are reads and writes. Each binding belongs to
the code that runs it: a module, a function or an instance field.

| File | What it does |
| --- | --- |
| `model.ts` | The types |
| `index.ts` | `buildGraph`: makes the nodes, then connects reads, imports and writes |
| `classify.ts`, `classification.ts` | Asks each feature, in one fixed order, whether a binding is its own |
| `rules.ts` | `isReactive(node)` and `pending(node)` |
| `inputs.ts` | `InputQueries`: what running a piece of code reads and writes, through the functions it calls. Each is worked out once |
| `data-calls.ts` | The framework's data functions, also under another name |
| `escaping.ts` | What each escaping function reads |
| `test-helpers.ts` | `inspect(source)` for the tests of features |

| Kind | Folder | What it is |
| --- | --- | --- |
| `Prop` | `features/props` | A component's parameter, or a name taken out of it |
| `Ref` | `features/refs` | A binding given to `ref=` |
| `Source` | `features/sources` | `$fetch`, `$read`, a server function's call, or a function that returns one |
| `State` | `features/state` | A value that changes and is not computed from something that does |
| `Derived` | `features/derived` | A value computed from something that changes |
| `Constant` | `features/state` | Never written, reads nothing that changes |
| `Opaque` | `core/graph` | What the compiler can't prove |

Features are asked in this order, and the first to claim a binding has it: props, refs, sources, state and
derived. What nobody claims is opaque.

1. **Reactive.** A node is reactive when it reads a prop, state, derived value, source, ref or opaque value,
   directly or through others. A global is, only when the program writes it.
2. **Pending.** `pending(n)` is every source `n` can reach. It is a list of candidates: whether a branch runs is
   decided later.
3. **Opaque is never an error.** An unknown call runs again only when one of its inputs changes, so
   `const id = setInterval(…)` runs once.

**A question about one binding must never scan the whole module.** `size.test.ts` checks that the time grows with
the module's length and no faster.

## plan

The plan says what to emit: a tree of regions made from the JSX, in which each place names what it reads.

| File | What it does |
| --- | --- |
| `model.ts` | The types: `ModulePlan`, `ComponentPlan`, `Template`, and each kind of place |
| `index.ts` | Plans the components of a module and calls the features' planners |
| `template.ts` | The elements of a template, its fixed markup and its places |
| `jsx.ts` | Whitespace, attribute names, namespaces, which attributes are properties |
| `content-rules.ts` | An element gets its content from one place only |
| `storage.ts` | Where a binding is kept: the module, a function or a block |
| `evaluation.ts` | What running an expression again would do |
| `foreign-reads.ts` | Which property reads may run a getter of an object made by code we don't compile |
| `made-by-library.ts` | Which names hold an object a library made ([state](state-and-derived.md#what-a-library-made)) |
| `kept-inside.ts` | Functions that keep their values to themselves ([state](state-and-derived.md#what-a-function-keeps-to-itself)) |
| `plain-functions.ts` | Functions that need no tracking at all |
| `static-data.ts` | Data that is never written, so its reads are constants |
| `derived-from.ts` | Which values something is derived from |

Places are evaluated in the order the author wrote them: a parent's attributes, then its children. Nodes are
created in another order, so the two are kept apart.

- **One source of content.** `<div innerHTML="…">` with children is an error, since nothing says which one wins.
  Whitespace and comments are not children. A component's own `innerHTML` prop is its own business.
- **Literal children are fixed text.** `{"text"}` and `{3}` go in the template, as plain text does. Children
  given to a component stay values, as it can read them.
- **Form fields.** A `<select>`'s `value` is written after its options, and an `<input>`'s after `type`, `min`,
  `max` and `step`, because a range cuts a value off at the limits it has.

### Dynamic attribute values

`null` and `undefined` leave an attribute out. A boolean follows one table:

| Attribute | `true` | `false` |
| --- | --- | --- |
| HTML's boolean ones: `disabled`, `hidden` | `""` | left out |
| `spellcheck`, `draggable`, `contenteditable`, `writingsuggestions` | `"true"` | `"false"` |
| `translate` | `"yes"` | `"no"` |
| `autocorrect` | `"on"` | `"off"` |
| `aria-*` | `"true"` | `"false"` |
| any other, and all others in SVG | `"true"` | left out |

The rule is `booleanText` in `packages/runtime/src/html-attributes.ts`, for an attribute and for spread props. A
literal boolean follows it in the compiler (`booleanAttributeText`, `jsx.ts`). **The lists of names exist twice,
in the compiler and in the runtime: change both.**

`value` is a DOM property on `<input>`, `<textarea>`, `<select>` and `<option>`, and an attribute on every other
element. Names of HTML attributes are written in lower case, as a server's DOM keeps what it is given; SVG names
keep their case (`viewBox`).

## emit

Emitters read the plan and the graph, never the author's syntax. They build new syntax and print it.

| File | What it does |
| --- | --- |
| `dom.ts` | Puts a module together: templates, components, places |
| `shared.ts` | State that functions share, and values computed outside components |
| `template.ts` | A template's description, its clone and the steps to each node |
| `sites.ts` | The first write of each place, and its update |
| `text.ts`, `text-component.ts`, `flat-component.ts` | The program that gives HTML as text ([server HTML](server-html.md)) |
| `whole-pages.ts`, `printed-fill.ts` | The same, for whole pages and for the rows of a list |
| `verify.ts` | Checks a text program against its template |
| `render-value.ts`, `program-shapes.ts` | JSX kept in a value, and programs of one shape sharing one function |
| `row-list.ts`, `read-fields.ts` | Rows of a list, and the fields each row reads ([optimizations](optimize.md)) |
| `route-runs.ts` | Routes side by side shown with one call |
| `component-key.ts` | The key that hot replacement matches |
| `await.ts` | Makes edits before and after an `await` show |
| `recovery.ts` | Puts the current owner back after a `try` |
| `held-reads.ts` | Reads that only go into a library's object |
| `chains.ts` | Optional chains, below |
| `patterns.ts` | Binding patterns |
| `locals.ts` | Drops generated variables nothing uses |
| `names.ts` | New names that clash with none of the author's |
| `quote.ts`, `copy.ts` | Build syntax from a snippet; copy the author's syntax with replacements |
| `site-notes.ts` | Notes for the devtools, in a hot build |
| `print.ts`, `source-map.ts` | The printed code and its map to the author's text |

**Templates.** A template is one hoisted description: nested `[tag, attributes, ...children]` lists. The runtime
builds it once for each document and namespace, and each mount clones it and walks to the nodes it needs. No HTML
is parsed, so tables, SVG and text side by side need no special case. A component returns its clone as it is,
even with several roots.

**Text places.** A place writes text directly until its value is an object (stored JSX, an array). Only then does
it get a slot that can hold any content: `childSlot(…)`.

**Stored JSX** is one program for HTML and SVG. In a server build it also carries `print`, which gives the HTML of
a row as text when all its values can be text.

**Copies of copies.** Rewrites stack: one may replace a node that another already copied. `copy.ts` remembers
where each copy came from. A finished component tree is sealed (`finishCopy`), so a later pass finds the nodes it
made and never goes back to the author's.

### Optional chains

`list?.push(x).toFixed()` is `undefined` when there is no list. An edit is emitted as a call around its link,
which would end the chain there and run the rest on `undefined`. So `keepShortCircuits` tests the link first:

```js
(_chainHead = list) == null ? void 0
  : observeMutation(…).finish(_chainHead.push(x)).toFixed()
```

- Each optional link gets one test, innermost first. `own.at?.(0)` keeps its receiver.
- The test is about the optional link only. A call that returned nothing still fails after it.
- `delete own?.data.gone` is a chain too, and gives `true` where it stops. To ask whether a member is deleted,
  use `deleteOf` (`core/syntax.ts`), which looks through the chain.
- A chain that nothing wraps stays as written.

## Messages

Every error and warning of the compiler, `.auwla`, the build tools and the runtime comes from one
`Explanation { what, why, fix, example?, code }` and reads like this:

```
auwla: <what, naming the author's code> (path:line:column)

  N | the authored line
    |     ^^^^ the whole node

Why: <one sentence>
Fix: <what to do>
  Not like this: <code>
  Like this:     <code>

[CODE] docs/reference/errors.md#<code>
```

- `what` names the author's code, never something inside the compiler, and ends without a period.
- Each code has an entry in `docs/reference/errors.md`, written in the same change. A code that is no longer used
  is never given to something else.
- Code families: `AW-C` components, `AW-E` and `AW-I` markers, `AW-D` server data, `AW-H` head, `AW-L` slots,
  `AW-R` routes, `AW-S` server, `AW-K` packages, `AW-P` setup, `AW-T` syntax, `AW-W` warnings, `AW-B` bugs of the
  compiler. `.auwla` has `JPX` and `CSS`.
- Valid JavaScript is never an error. Errors are for the framework's own API.

## Where to add things

- A new kind of binding: a kind here, a feature that owns it, and a place in the order.
- A new kind of place in the markup: a type in `plan/model.ts`, planned and emitted by its feature.
- Never a concept's meaning.
