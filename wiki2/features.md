# Further authoring features

The [universal components web prototype](../wiki7/elements.md) uses the
existing markup grammar and plugs into the build through the source-language
API. JSX+ supplies the normalized TSX. The prototype owns built-in names
and browser definitions.

State: proposals and later slices extending the compiler. Quoted text/direct
children are the new authoring direction in [syntax](syntax.md). Normal refs
already exist and are preserved as mapped in [refs](refs.md).

This page owns the remaining prototype backlog until a feature has enough rules,
files and cases to deserve its own page. Extract it at that point and update the
index; do not leave duplicated contracts here and on the new page.

## Candidates and questions

| Feature / design IDs | Current position | Before a usable slice is complete |
| --- | --- | --- |
| Events, DX-04/05/06/21/53 | Implemented in `packages/jsx-plus/src/events/` and `packages/events` (`@auwla/events`); ordinary `onClick` stays available | See [spec/events.md](spec/events.md) for handler forms, `$event`, inline/runtime modifiers, order, cleanup and scope shadowing |
| Modifiers, DX-07/08/09/53 | Implemented: basic modifiers inline (zero runtime import); timing/action/guard/listener modifiers in `@auwla/events`, auto-imported unless shadowed in scope | Broader gestures/hotkeys remain separate slices below |
| Bindings, DX-10/11/12 | Named `bind:value` and `bind:checked` are recommended | Define writable targets, composition/reset behavior, types, binding/handler order and SSR/adoption reconciliation; selected-button styling is a separate feature |
| Classes/styles, DX-13/42 | Dot-style element classes are planned; `@.loading` selects that ordinary class on the same element | Exact conditional element spelling, merge/ownership order, spreads and removal remain open |
| CSS, DX-20/24/41/42 | Planning only: native CSS first, then compact/grouped conditions; aliases later; Tailwind removed | Review scope, value boundaries, cascade, breakpoint configuration, compiler-owned CSS delivery and editor support before implementation |
| Hotkeys, DX-16 | Element/region ownership proposed | Define editable-field behavior, focus/modal scope, conflicts, native activation and unregistering |
| Gestures, DX-17 | Pointer-based convenience proposed | Define coordinates, thresholds, cancellation, pointer capture and disposal; reuse normal mutations |
| Observers, DX-18 | Observer convenience proposed | Distinguish visibility state from temporary flags; define options, initial state, pooling and cleanup |
| Async examples, DX-22 | Separate reactive writes from request ordering | Prove stale-response handling and disposal; debounce alone does not define which response may publish |

Detailed original examples and research remain in [dx.md](../dx.md). Its unaccepted
spellings are discussion material; copying one into a fixture does not accept it.
The [CSS design companion](../dxcss.md) owns the native-first sequence, full-property
conditions (`padding:4px @md:30px @.loading:40px`), future dot-class authoring,
compile-time CSS output and editor support. Tailwind/provider plans are superseded;
property aliases remain later work. Documentation does not authorize implementation.

## Acceptance pattern

For any feature selected into a slice, add its exact contract, real/planned file
map and acceptance IDs to its owning page. Include:

- One useful complete example and an ordinary JavaScript/JSX equivalent where possible.
- Initial execution, an update, and teardown or replacement when resources are owned.
- Explicit event/callback timing and evaluation-count assertions where observable.
- Type errors, safe edits and incomplete syntax for its new authored constructs.
- SSR/adoption behavior before making an integration claim.

Event examples use quoted literal children and direct expression children. Normal
refs use `ref={target}`. No feature requires a `$`-prefixed ref or a second state,
mutation or scheduling system.

## First event and binding slices

P5 should settle a small event matrix before introducing modifiers. P6 should
start with a text input and checkbox, checking the write target as well as its
read type. Split either slice if the first counterexample changes the contract.
Other features can be promoted in the backlog when user feedback or prototype
evidence makes them the next useful step.
