# Decisions

Newest first. Each says what it trades and what would reverse it.

| Date | Decision | Reason |
| --- | --- | --- |
| 2026-12-11 | **The server renders through compiled server views: one path, no string DOM, no fallback** (`design.md`). The compiler prints each component's plan a second time, in server builds only; setup, versions, sources and `_update` are printed by the same emitters, only the view differs. | The user: "we need max optimization and correctness not some two path that will drift". Measured: today 11.5 ms for the 1,000-row table, a hand-written writer with byte-identical HTML 0.31 ms. Tuning the string DOM tops out near 2×. Drift is ruled out by the delivered-mode suite asserting no adoption mismatch, and by byte equality with today's HTML until the string DOM goes. Would reverse only if a site kind proves impossible to print without nodes, which the audit (`audit.md`) checks first. |
| 2026-12-11 | **Branch `ssr-renderer` starts from `main` at `b1090740`.** | It holds the `auwla()` setup-error fix found by the same benchmark. |
