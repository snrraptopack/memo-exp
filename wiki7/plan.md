# Prototype plan

**Status on 2026-12-20** — The design is recorded. All implementation and
platform checks below are pending.

## 1. Check the authoring experience

- [ ] Decide how a project opts in. Verify that existing projects keep their current behavior.
- [ ] In one web fixture, use `<View>` and `<Text>` alongside SVG `<view>` and
  `<text>`. Verify that the SVG nodes retain their namespace and types.
- [ ] Check the [name resolution examples](elements.md#existing-names) in the
  editor and the build. Verify that imported and local components keep their
  own props and that `new Text("Map")` still creates a browser text node.
- [ ] Check that the editor and build agree on names and props. A mistaken
  `disabled="false"` should report the expected boolean at the attribute.
- [ ] Check that a web-only dependency is absent from the native entry and
  Lynx is absent from a plain web build.

## 2. Run the same counter on two renderers

Keep the [counter](elements.md) in a self-contained fixture. Use the same
source for both builds. Start with a browser and one Lynx host.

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
