# Progress

Baseline `b1090740`. On 2026-12-13 the compiler type check and 213 focused tests passed.
The [browser probes](findings.md) exposed missing work and identity checks.

1. Share list matching and movement across compiled elements and general values.
2. Preserve keyed identity in JSX+ conditional loops and check the emitted program.
3. Check the cached row timestamp against unrelated and in-place edits.
4. Investigate class calls and local handler declarations under the existing safety rules.
5. Check the combined changes in browser builds, including focus, teardown and updates.

Update this page with the tests, remaining risks and evidence for each step.
