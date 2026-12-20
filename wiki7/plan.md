# Prototype plan

The same app builds for Chromium and Windows Lynxtron. Both runs cover
independent instances, disabled controls and a conditional remount. A separate browser
fixture covers HTML and SVG compatibility and events delivered after
teardown. Mobile verification is pending.

## 1. Check the authoring experience

- [x] Opt in using the existing source-language setting. Modules without built-ins retain their normalized output.
- [x] In one web fixture, use `<View>` and `<Text>` alongside SVG `<view>` and
  `<text>`. Verify that the SVG nodes retain their namespace and types.
- [x] Check name resolution and the survival of `new Text("Map")` in generated source.
- [x] Type-check the generated TSX. A mistaken `disabled="false"` reports a type error.
- [x] Connect the opt-in mapper. Check authored prop diagnostics, attribute completion, and the props of an imported `Text`.
- [ ] Offer completion for partially typed built-in names.
- [x] Keep Lynx tooling outside the Auwla workspace. Its fixture reuses
  Auwla's runtime for state and writes.

## 2. Run the same counter on two renderers

Both builds use the same [app fixture](../packages/universal/tests/fixtures/counter/App.auwla).
The web build checks keyboard and click input. The Lynx smoke test invokes
the same compiled callback through the native control adapter.

| Action | Expected result |
| --- | --- |
| Mount twice | Both counters show 0 and 0. |
| Activate the first counter once | Its labels show 1 and 2. The second counter stays at 0 and 0. |
| Activate twice more | The first counter shows 3 and 6 and becomes disabled. |
| Attempt another activation | Both labels stay unchanged. |
| Activate the second counter, then toggle the first off | The first leaves the tree. The second keeps its view and shows 1 and 2. |
| Toggle the first counter back on | It starts at 0 and 0. One activation increments it once. |

Separate checks deliver a late event to a removed web control and to a
disposed Lynx control. Both ignore that event.

Verify keyboard activation and accessible names where supported. Compare
existing HTML and SVG output before and after enabling the prototype.

## 3. Verify host support separately

Record the OS, host version and observed results for each run. A successful
desktop test leaves Android and iOS unverified. Exercise at least one mobile
host and one desktop host before claiming support for both. Use those results
to decide which styling, input and scrolling behavior to explore next.

The [Lynx experiment](lynx.md) exercises the compiled counter, including
retained text nodes, disabled presses, and a fresh counter after teardown.
