# Spec revisions

## 0.1-draft, revision 17 — 2027-01-01

- [events.md](events.md), S-EVENT-VALUE: the type check accepts a handler without parameters wherever it accepts one that
  takes the event: with modifiers (`@submit.prevent=add`), beside `bind`, and as a member (`store.reset`). Such
  a handler was reported as an error. One for something else is reported at its own place. What runs is unchanged.

## 0.1-draft, revision 16 — 2026-12-31

- [grammar.md](grammar.md), G-BOUNDARY rule 7: a text in backticks after another child is a child of
  its own. `` <b /> `text` `` and `` name `text` `` were one expression, a tagged template, which
  called the element or the name when the page ran. A tagged template keeps its meaning where the
  template touches its tag, or inside parentheses.
- A template with `${…}` after children on the same line, `` "a " <br /> `${x} b` ``, is read rightly.
  It was reported as a quoted text that is never closed.

## 0.1-draft, revision 15 — 2026-12-27

From a review of revisions 13 and 14 in a real browser. No syntax changed.

- [events.md](events.md): a handler of several statements works with runtime modifiers as it does
  without, and is `async` when any statement awaits. `await` in a modifier's arguments is JPX1016.
  A list row's mounted chain reads the row's newest item. A delayed handler has `currentTarget`.
- [bind.md](bind.md): a number box keeps what is being typed. A `<select>` is written again only
  when its value or its options changed. `type={'checkbox'}` counts as a literal type.

## 0.1-draft, revision 14 — 2026-12-27

Two-way form control bindings (`bind=target` / `bind={target}` / `bind=(target)`):

- New [bind.md](bind.md) (`G-BIND`, `S-BIND-ELEMENT`, `S-BIND-ORDER`, `D-BIND`): pure compile-time lowering inside `packages/jsx-plus/src/bind/` with zero runtime imports for standard bindings.
- Auto-selects read prop, DOM event, and coercion from `<input>` (`text`/default/dynamic, `checkbox`, `radio`, `number`, `range`), `<textarea>`, and `<select>` (single and `multiple`).
- Guarantees `bind` updates its target before any authored `@input`/`@change` or `onInput`/`onChange` handler runs, regardless of attribute order (`dx.md` §6.3).
- Compiler/runtime `<select value={...}>` support: defers `<select>`'s `value` write until after `<option>` children mount (supporting dynamic `for` options) and accepts `readonly string[]` for `<select multiple>`.
- New diagnostics `JPX1020`–`JPX1022`.

## 0.1-draft, revision 13 — 2026-12-26

The user's direction (DX-53): `@event` attributes and modifier chains with a separate
tree-shakeable runtime package (`@auwla/events`).

- New [events.md](events.md) (`G-EVENT`, `S-EVENT-VALUE`, `S-EVENT-TARGET`, `S-EVENT-MOD`,
  `D-EVENT`): `@event.mod1.mod2(args)=value` in `.auwla` opening tags.
- Basic modifiers (`.prevent`, `.stop`, `.stopImmediate`, `.self`, `.ctrl`/`.shift`/`.alt`/`.meta`/`.exact`,
  key/mouse guards, `.if(condition)`) compile inline with zero runtime imports.
- Runtime modifiers (`.debounce`, `.throttle`, `.cooldown`, `.delay`, `.once`, `.outside`,
  `.log`, `.emit`, `.flag`, `.sel`, `.closest`, `.mod`, `.key`) auto-import aliased helpers
  from `@auwla/events` unless shadowed by a binding of that name in lexical scope.
- New diagnostics `JPX1016`–`JPX1019` for malformed event syntax, `.passive`+`.prevent`
  conflicts, dispatch modifiers after timing modifiers, and DOM-only modifiers on components.

## 0.1-draft, revision 12 — 2026-12-13

S-FOR and S-LIST make a sole conditional the row expression. A selected
single element supplies its own key. A generated fragment used to hide that
key from list matching. FOR-003 checks identity across a reversal. The grammar
and authored syntax view are unchanged.

## 0.1-draft, revision 11 — 2026-11-27

The user's direction (DX-55, FINALIZE D22): a value per row is declared in the row.

- New G-DECLARE and S-DECLARE: a `const` among an `if`/`else` or `for` block's
  children belongs to the block, runs before its children, and is worked out
  again when what it reads changes; each loop row owns its own. A block that
  declares one lowers to a block-bodied row callback, or for an `if` branch an
  arrow called in place. That wrapper is stated, not hidden: `return`, `break`
  and `continue` stay errors, so it changes no control flow. This revises the
  earlier "no declarations, no function wrapper" rule in grammar.md and
  semantics.md for `const` only.
- New JPX1015 for a statement where a child is expected (a declaration other
  than `const` in a block, a declaration directly in an element body, `return`,
  `break`, `continue`, other statements). These were the uncoded `HOST` error.
- The syntax view gains `Declaration` in a ChildBlock's children.
- Add PARSE-016, DECLARE-001, DECLARE-002, ERROR-022 and ERROR-023.

## 0.1-draft, revision 10 — 2026-11-16

The user's direction: children need no `;`, and quoted attribute values take `{}`.

- G-BOUNDARY rule 2: where the host would need a `;` between two pieces at the
  child level, the second starts a new child. `<b>"x"</b> "text"`,
  `"Total: " count " people"` and `first second` now parse. Continuation still
  wins (`"a" + b`, `label (x)`), errors inside delimiters stay host errors, and
  a comma stays JPX1005.
- G-BOUNDARY rule 5: `<` followed directly by a name starts a sibling tag after
  whitespace or quoted text: `"Label" <input />`, `count <b>"x"</b>`,
  `"Price:"<b>price</b>`. `value < limit` and `format<string>(x)` keep their
  host meaning. `count<span>` stays a comparison, and JPX1005 now asks for a
  space there (the repair inserts one) instead of a `;`. `;` remains valid.
- G-INTERP: quoted attribute values take `{expression}` substitutions and `\{`,
  lowered to a template value. Values without a brace keep their JSX meaning.
- New JPX1014: a substitution that is not one expression (strict builds), or an
  attribute substitution that is only a count (`pattern="\d{3}"`).
- Clearer messages for JPX1005 (comma, missing space), JPX1012 and JPX1013.
- ERROR-016, ERROR-017, ERROR-018 and ERROR-005 expected JPX1005; their sources
  are now PARSE-011 to PARSE-014. Add PARSE-015 and ERROR-019 to ERROR-021.

## Unfinished tag editing — 2026-11-15

- Add D-TAG-EDITING: actionable element/fragment messages, native completion of
  unfinished names and frontend-backed closing proposals. Existing JPX tag codes
  and ranges are unchanged; accepted production syntax is unchanged.
- Permit checking-only root/ancestor closers at EOF or host boundaries. Quarantined
  children stay unmapped and their errors remain visible. Retain native host EOF
  diagnostics without granting generated closers any authored edit span.
- Keep editor settings and insertion lifecycle in the adapter/native handler;
  shared syntax proposals remain usable without a VS Code dependency.

## CSS-4 source-aware editor assistance — 2026-11-15

- Add injected URI/file/directory access for relative `@use` path and style-ID
  completion, including incomplete calls, CSS escapes and safe applied edits.
- Reuse the existing named-style validator for missing sources/IDs, duplicates,
  cycles and transitive errors. Carry the actual originating use and retain
  authored UTF-16 ranges/related information. Keep header errors unclamped.
- Prefer unsaved source text; invalidate affected consumers after source changes,
  creation, deletion and close. Discard stale async results and release watchers.
  Untitled documents defer relative lookup until they have a source directory.
- Retain the host-free single-file profile. Optional injected resolvers support
  aliases; VS Code project-alias configuration is not wired in this slice.
- DX-50 keeps class groups native (`&.classname`) instead of adding `@.classname`.

## CSS-2c grouped numeric conditions — 2026-11-14

- Add `@700 { ... }` / `@700px { ... }` in place as native minimum-width media
  queries, with nested selectors, nested groups and shared named styles.
- Extend compact clauses to inherited declarations in numeric/native grouping
  blocks. Emit `&` for inherited subjects, retaining class specificity and order.
- Preserve later declarations with explicit `&` rules where a native CSS bundler
  otherwise collects bare declarations ahead of nested groups. GROUP-006 and
  both-mode DOM fixtures check the actual cascade, not only output strings.
- Add GROUP-001 through GROUP-016, original UTF-16 diagnostics, shared checking
  projection and TextMate rules. Tests use their own fixture apps under rule 16;
  `examples/style-groups` is a separate editable gallery.

## Document subjects in local styles — 2026-11-14

- Fix unreachable explicit `html`, `body` and `:root` subjects inside local
  blocks. They retain native document meaning; ordinary descendant/list/pseudo
  alternatives remain scoped. Carry proven document targets through nested `&`.
- The user's stress-test theme exposed the bug. Preserve their file and fix
  compilation. The existing nested-body output assertion changes intentionally
  because it previously pinned unreachable document declarations; DOM tests now
  verify root variables, body typography, visible button backgrounds and isolation.

## CSS-2b compact numeric conditions — 2026-11-14

- Record the user's `@700` / `@700px` equivalence. Both emit inclusive minimum
  viewport-width media queries, without breakpoint names or configuration.
- Accept finite nonnegative CSS numbers, with implicit pixels or explicit
  `px`, `em`, `rem` (relative-unit support is provisional). Preserve authored
  order, specificity and existing class clauses; a chain does not imply AND.
- Add RESP-001 through RESP-018, native value assistance, shared highlighting
  and a real scoped multi-file responsive example. Grouped blocks remain later.

## CSS-3b — 2026-11-14

- Cross-file `@use(path, id)` uses compiler-owned source resolution, caching and
  watching. Style-only modules introduce no JS import or output. Definitions
  retain authored error positions, and relative URL/native import targets are
  rebased into the consuming stylesheet. Detailed builds accept `assetSources`.
- Accept implicit native nesting through a shared CSS Tree block-dispatch fork.
  The explicit-`&` limit is superseded. SCOPE-009 now accepts type/pseudo nesting;
  SCOPE-011 adds class nesting. Structural completeness remains required locally.
- Expand the actual gallery with source-only `styles/Frames.auwla` and
  `Palette.auwla`, nested selectors, an SVG and native CSS reset import. Add
  cross-file/cycle/URL/project/side-effect and Vite fan-out/recovery evidence.

## CSS-3a — 2026-11-14

- Extend CSS-1 with local-by-default module styles, direct component-body
  declarations, explicit globals and named definitions. CSS-004 now checks the
  unsupported `scoped` attribute; plain `<style>` is intentionally accepted.
- Record the user's `@use(path, id)` syntax, without fragments. First slice
  resolves same-file definitions and applies them in the consumer's scope;
  cross-file resolution remains the next compiler-owned integration slice.
- Add `style-scopes.md` and SCOPE-001 through SCOPE-010. Definition-only named
  blocks, static declaration placement, zero-specificity subject markers and
  explicit globals for named CSS resources are provisional profile choices.
- The pinned CSS Tree block grammar supports nested rules starting with `&`.
  Local implicit nesting and incomplete structural braces are rejected before
  rewriting, including type/pseudo selectors that otherwise look like declaration
  fallbacks. Globals preserve native implicit nesting. Explicit native nesting
  retains external ancestor qualifiers and declaration order.

## 0.1-draft, revision 9 — 2026-11-14

- Diagnostics only; no accepted syntax or meaning changes. A `<` comparison is
  still never turned into a tag.
- Closes revision 8's gap. When the joined tag has the enclosing element's
  name, `<p>"a" <p>"b"</p></p>`, the first `</p>` closes the outer element and
  the last one failed later: a host regex error, or JPX1001 in a parent. Such a
  comparison is now a candidate. If the file fails after it, and inserting `;`
  before that `<` gets past the failure, the error is JPX1005 over its opening
  tag, with that `;` as the repair. The editor reports it too. Code that does
  not fail is never reported (`<b>x < b > y</b>`, `<b><b>x < b > y</b></b>`).
- An opening tag that meets a closing tag's `</` before its own `>`, such as
  `<section><Badg</section>` while typing, is an incomplete opening tag ending
  before that `</`. Before, the closer's `>` ended it, and the enclosing element
  was reported unclosed (JPX1002). Editor recovery closes it as ` />` for
  checking only.
- Add ERROR-018. Existing fixtures and codes are unchanged.

## 0.1-draft, revision 8 — 2026-11-13

- Diagnostics only; no accepted syntax or meaning changes. G-BOUNDARY rule 5
  still never turns a `<` comparison into a tag.
- JPX1005 (D-RECOVERY) also covers a tag with a body written after a text or
  expression child without `;`: `"Retry?" <button>"Retry"</button>`. The host
  reads `"Retry?" < button > ...` as a comparison, so the scan met `</button>`
  first and reported JPX1001 there. When that closer's name follows a `<` read
  as a comparison, and the text from that `<` to the closer reads as one whole
  element, the error is JPX1005 over that element's opening tag. A mismatch
  without such an element stays JPX1001.
- A fragment `<>` in the same position is JPX1005 over `<>`, with the separator
  message instead of the host's.
- Not covered: when the joined tag has the enclosing element's own name
  (`<p>"a" <p>"b"</p></p>`), the first `</p>` closes the outer element and the
  comparison is valid host code, so the stray closer is reported later.
- Add ERROR-016 and ERROR-017. Existing fixtures and codes are unchanged.

## 0.1-draft, revision 7 — 2026-11-11

- DX-37: quoted child text supports `{expression}` substitutions (G-INTERP,
  S-INTERP), lowered to native templates. This reserves unescaped `{` at child
  level; use `\{` for literal text. Ordinary nested host strings and attributes
  retain their existing rules; native backticks still use `${...}`.
- Substitution strings, comments, regexes and nested delimiters use host tokens.
  String coercion, evaluation order and reactivity follow native templates.
- The small syntax view retains an Expression's complete authored spelling;
  generated template punctuation is unmapped and copied expressions stay exact.
- New JPX1012 (missing interpolation closer) and JPX1013 (empty interpolation),
  both at the opening `{`. Add PARSE-010, ERROR-014/015 and TEXT-004.

## 0.1-draft, revision 6 — 2026-11-11

- Diagnostics only; no accepted syntax or meaning changes. Inputs that were
  already rejected now get an error at their actual cause, found while making
  editor recovery handle half-finished edits.
- New JPX1011 (G-FOR, D-RECOVERY): a child `if`/`for` header `(` with no `)`,
  at the `(`. Previously the scan ran to the end of input and reported the
  surrounding element as unclosed (JPX1002).
- JPX1001 also covers an incomplete closing tag (`</p` with no `>`), ranged from
  `</` through its name. Previously the reader took a later tag's `>` and name.
- JPX1009 also covers an empty value before `>` (`<input value=>`), at the `>`.
  Previously `=>` lexed as one token and the tag ran on to a later `>`.
- A host error from an unclosed attribute `{` is reported at that `{`, not over
  the rest of the file.
- Add ERROR-011, ERROR-012 and ERROR-013. Existing fixtures and codes are unchanged.

## 0.1-draft, revision 5 — 2026-11-11

- User-requested direct loops (step 3; DX-35). New G-FOR/S-FOR: a child-level
  `for (const binding of iterable) { children }` with any binding pattern. The
  body holds child items only, like `if` blocks.
- Lowering is `{Array.from(iterable, (binding) => row)}`. A body that is one
  element or fragment is the row, so its `key` is the row key; otherwise it is
  one fragment per iteration. Any iterable works.
- Stated deviations: `await`/`yield` in a loop body are errors (it is a callback
  in the normalized program); a non-iterable array-like is read by index; a local
  `Array` binding is unsupported. The earlier "no hidden function wrapper" rule
  still holds: this callback is specified, not hidden.
- New JPX1010 for other loop forms (`let`/`var`, no declaration, `for...in`,
  C-style, `for await`). JPX1006 now also covers a non-block loop body.
- G-BOUNDARY rule 4 extended: after complete markup, a direct `if`/`for` on the
  same line starts a sibling. Previously `<li/> if (x) {...}` on one line reported
  a misleading JPX1007.
- New `Loop` syntax-view node in ast.md and ast.schema.json. Add PARSE-009,
  ERROR-009, ERROR-010, FOR-001 (keyed reorder keeps nodes) and FOR-002 (a `Set`
  iterable with per-iteration closures).

## 0.1-draft, revision 4 — 2026-11-11

- Diagnostics only; no accepted syntax or meaning changes. Inputs that were
  already rejected now get a JSX+ code and a repair instead of a raw host message.
- New JPX1009 (G-ATTR): an undelimited attribute value that is not one host
  identifier, such as `onClick=handlers.add`, `value=true` or `onClick=addTask()`.
  It is ranged over the value. Plain JSX has no valid undelimited value.
- JPX1005 (G-CORE) also covers a top-level comma operator used as a child,
  ranged over the first comma. The grammar already required its parentheses.
- Add ERROR-007 and ERROR-008. Existing fixtures and codes are unchanged.

## 0.1-draft, revision 3 — 2026-11-11

- User-directed G-ATTR/S-ATTR addition: `prop=name` accepts one host identifier
  and normalizes to `prop={name}`. `onClick=addTask` passes the function unchanged;
  native dispatch supplies its event. Existing expression/event timing is intact.
- Preserve exact identifier spans and generate only unmapped braces. Bare calls,
  members, operators and literals still need parentheses or existing JSX braces.
- Add PARSE-008 and ATTR-002. No existing fixture meaning or diagnostic code changes.

## 0.1-draft, revision 2 — 2026-11-11

- User-directed G-ATTR/S-ATTR extension: accept `prop=(expression)` alongside
  existing `prop={expression}`. Normalize to ordinary JSX with native evaluation
  and event timing; no implicit callback or `@event` feature is added.
- Preserve copied parentheses/expressions and leave generated braces unmapped.
  Existing refs and `.tsx` attribute grammar retain their existing behavior.
- Add PARSE-007, ERROR-006 and ATTR-001, plus JPX1008 for an unclosed outer
  attribute parenthesis. JPX1003 also covers unterminated literals in these values.

## 0.1-draft, revision 1 — 2026-11-11

- Establish a core extension spec before parser implementation, following the
  organization of the inspected JASX specification.
- Define lexical contexts, direct child expressions, quoted text and block-bodied
  conditional children, with JavaScript continuation and explicit separators at
  ambiguous boundaries as provisional draft choices.
- Define source-range/syntax-view, evaluation, diagnostics and conformance contracts.
- Reuse compiler-next's pipeline and existing refs, attributes, lists, reactivity
  and ownership. No replacement compiler or ref implementation is introduced.
- Add a fixture catalog and checks that distinguish current-JSX baseline evidence
  from future extended-syntax conformance.
- Leave direct loops/declarations/abrupt child statements, shorthand events,
  bindings, class/style conveniences and packaging for later decisions.
- Record DX-30 as planned authoring direction: configured backend `.auwla` files
  are ordinary nonreactive code and may import Express/backend packages;
  isomorphic support is later work. Core markup grammar and fixtures are unchanged.
- DX-31 clarifies the implementation boundary: separate `packages/jsx-plus`
  normalizes into the existing compiler-next public API. Initial package fixtures
  now execute; no existing compiler/runtime feature is copied or modified.
- Implementation hardening adds parser-only async/generator contexts, child
  expression chunks, cached conditional bodies, nested-markup tail ranges and
  additional JPX1003/1004/1007 checks. These repair implementation gaps under the
  existing rules; no normative grammar, fixture expectation or code is revised.
- Initial TypeScript content-mapper probe shares the normalizer and verbatim
  mappings. Real CLI/LSP diagnostics, ref rename and invalid/restore edits now
  have focused evidence. Reactive-flow typing/editor acceptance remain open;
  this changes no language rule or existing fixture expectation.
- The first paired TypeScript checking profile uses existing compiler analysis
  facts and complementary diagnostic regions, clearing the original four gaps;
  applied ref/state rename tests pass. Follow-up hardening includes receiving
  declarations/JSX names, validated seeds/body assignments, spread facts and
  deferred/immediate callbacks. All 34 flow targets pass, and body-assignment/
  generic-helper programs execute in both compiler modes. Broader
  flow/editor acceptance remains open. No normative grammar or original target
  expectation changes; checking-only scaffolding never reaches runtime output.

Subsequent revisions name the affected rule/fixture IDs, observable change,
reason, and whether an accepted user direction is being revised. Keep open
design choices visible while evolving the draft.
