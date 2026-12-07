# Decisions

Newest first. Each says what it trades and what would reverse it.

| Date | Decision | Reason |
| --- | --- | --- |
| 2026-12-07 | **An app starts the devtools itself; nothing loads them automatically.** Reverses the 2026-12-06 decision below. | The user's choice: a site decides whether and where it gets them. The app imports `@auwla/devtools` and calls `startDevtools()` behind its bundler's development flag; the package has no side effects, so a production build drops it. Would reverse if setting it up proves a common stumble for new apps (then `create-auwla` could write the two lines). |
| 2026-12-06 | **The development host handles the inspector's editor request before app routing.** | In native development, the old request returned the app's HTML with HTTP 200. The host resolves a source from the browser build and hands its absolute path to Vite's launcher. Vite acknowledges the request before it knows whether the editor opened, so the panel reports the handoff and offers a direct VS Code link. |
| 2026-12-06 | **The compiler appends the inspector's startup to the development browser entry.** | Vite's dev server and Bun's `hot` builds use the same source graph and runtime records. The app and an explicit import share one inspector per document. |
| 2026-12-06 | **The devtools run over the app in the page, not in a separate window or an editor.** | The approved design: hover the real page, act on it, watch it change. A separate window would lose the hover and the marks on the page. |
| 2026-12-06 | **The devtools are an Auwla application, in a separate application runtime, rendered into a shadow root.** Supersedes a first version in plain DOM. | The user's choice: the panel will grow (recording, timeline, server stream) and is far easier to grow in Auwla, and it tests Auwla on a real app. A runtime of their own keeps their updates out of the page's batches; the shadow root keeps the styles apart. What they record must still skip their own work: later slices filter by application runtime. Their page-wide listeners attach when their root's ref mounts, just after mount. |
| 2026-12-06 | **The runtime's development records are the source of truth for "which component made this node"** (`hot.ts`). | They already exist for hot replacement, hold the definition key, the instance and its nodes, and are absent from production. A second registry would drift from them. |
| 2026-12-06 | **Branch `devtools` starts from `main` at `86b43223`**, the merge of `architecture/write-barriers`. | It holds the newest runtime, which the devtools hook into. |
