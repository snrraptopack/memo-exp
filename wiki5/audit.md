# Audit: what the server creates or reads as nodes today

Every node a server render makes, by who makes it, and what replaces it. "View" is a compiled
template's server record (`design.md`); "anchor" is a light node the runtime's region code still
inserts before, until slice 5 gives regions records of their own.

## Compiled output (`compiler/src/core/emit`)

| Today | Where | Replacement |
| --- | --- | --- |
| `cloneTemplate(cache, ns)`, then `firstChild`/`nextSibling` to each site's node | `template.ts` `emitNodes` | `cloneView(template, ns)`: one record whose holes are numbered at compile time; no walk |
| A multi-root clone, its roots numbered `N.0`, `N.1` | `adoption.ts` `noteTemplate` | The view writes `<!--[N.k-->` before root `k` |
| A root text or region moved into its own fragment (`_valueRoot`, `_regionRoot`) | `template.ts` | The hole stays in the view, which is the one node the caller inserts |
| Text site: `node.data = textValue(v)` | `sites.ts` `writeValue` | `view.v[k] = textValue(v)` |
| Child site: `childSlot(slot, text, v, owner, indexed)` | `sites.ts` | The same call on the hole's anchor (`viewAnchor(view, k)`), made only when the value is an object |
| Attribute, class, style, form action, property (`node[name] = v`), `leave` | `sites.ts` | The same setters on the element's record (`viewElement(view, k)`): one attribute implementation for both sides |
| Event site: `setListener` | `sites.ts`, `handlers` | Counts a listener (the build-time page needs it); on a `form`, notes the submit guard on its record |
| Ref sites | `features/refs` | Refs are `'disabled'` on the server: no record unless the ref code reads the node (check in slice 3) |
| Conditional placeholder (a comment) | `features/conditionals/dom.ts`, `cond.ts` | The hole's anchor comment |
| Row lists (`createRowList`), route slots (`routeSlot(s)`), fused text (`fuseText`) | `row-list.ts`, `route-runs.ts`, `sites.ts` | Anchors in holes until slice 5 |
| Spread props (`patchDomProps`), dynamic string tags (`tagHanded`) | `dom-props.ts`, `components.ts` | The element's record; a dynamic tag makes a record with no template |

## Runtime regions (`packages/runtime/src`)

All of these create anchors and comments through `text.ownerDocument` and insert with
`insertBefore`. They keep working over anchors in slices 2 to 4 and get records in slice 5:
`render-value.ts` (value slots, lists, pages, `valueBranch`, `expandFused`), `cond.ts`,
`prepared-region.ts` (`Group`, sources), `row-list.ts`, `content-region.ts` (server pages, through
`htmlWriter`), `head.ts` (blocks built off the page; `serverPageHead` reads them), `transition.ts`
and `router/scroll-restoration.ts` (hand-written components returning a node),
`data/source-presentation.ts`, `server-form-action.ts` (hidden inputs appended to a form).

## Server package

| Today | Replacement |
| --- | --- |
| `string-document.ts`: elements, texts, comments, fragments, `StringHtmlChunk` (a page's HTML; a leaf record, `ViewHtml`, since 2026-12-12) | Elements go with slice 3; the light texts, comments and containers stay as anchors until slice 5, then go |
| `session.ts`: `numberedDocument` over the string document, creation ids in a WeakMap | Ids in a field of each record |
| `stream-regions.ts`: scans `aw:g`/`aw:c`/`aw:l` comment ranges and compares their HTML | Region records with a dirty flag (slice 6) |
| `dom.ts` (`renderWithDom`, LinkeDOM) | A test oracle only; checked in slice 7 |
| Initial delivery (`initialKey`, `aw:initial` markers, `<!--aw:empty-->` addresses) | Kept: the view writes the same addresses |

## Not reached on the server

`hot.ts` (server builds have `hot: false`), `leave.ts` animations (`mode` checks), `announce.ts`
(browser navigation only), adoption itself (`adoption.ts` is the browser's).
