# Prototype plan

The web counter builds and runs in Chromium. The fixture covers independent
instances, keyboard and mouse activation, disabled controls, and events
delivered after teardown. Mobile and desktop verification are pending.

## 1. Check the authoring experience

- [x] Opt in using the existing source-language setting. Modules without built-ins retain their normalized output.
- [x] In one web fixture, use `<View>` and `<Text>` alongside SVG `<view>` and
  `<text>`. Verify that the SVG nodes retain their namespace and types.
- [x] Check name resolution and the survival of `new Text("Map")` in generated source.
- [x] Type-check the generated TSX. A mistaken `disabled="false"` reports a type error.
- [x] Connect the opt-in mapper. Check authored prop diagnostics, attribute completion, and the props of an imported `Text`.
- [ ] Offer completion for partially typed built-in names.
- [x] Keep Lynx tooling outside the Auwla workspace. The standalone native
  experiment builds without Auwla's browser runtime.

## 2. Run the same counter on two renderers

Use the same [counter fixture](../packages/universal/tests/fixtures/counter/App.auwla)
for both builds. The web build has a browser integration test. The next
renderer should cover the same cases on one Lynx host.

| Action | Expected result |
| --- | --- |
| Mount twice | Both counters show 0 and 0. |
| Activate the first counter once | Its labels show 1 and 2. The second counter stays at 0 and 0. |
| Activate twice more | The first counter shows 3 and 6 and becomes disabled. |
| Attempt another activation | Both labels stay unchanged. |
| Remove the first counter and deliver a late event | No handler runs for the removed counter. The other counter still works. |
| Mount a fresh counter | It starts at 0 and 0. One activation increments it once. |

Verify keyboard activation and accessible names where supported. Compare
existing HTML and SVG output before and after enabling the prototype.

## 3. Verify host support separately

Record the OS, host version and observed results for each run. A successful
desktop test leaves Android and iOS unverified. Exercise at least one mobile
host and one desktop host before claiming support for both. Use those results
to decide which styling, input and scrolling behavior to explore next.

The [Lynx experiment](lynx.md) has a Windows smoke test for the native
operations. The shared `.auwla` fixture still needs a native compiler output.
