# Instructions for coding agents

Read this file first. For JSX+ prototyping on `prototype/jsx-plus`, continue at
`wiki2/README.md` and its short reading order. For the compiler rewrite, continue
at `wiki/README.md`. For `.auwla.md` documents (Markdown with Auwla components), continue
at `wiki3/README.md`. All tracks follow `wiki/rules.md` and the user's latest
instructions. Work not yet done across the tracks is listed in `FINALIZE.md`.

## Repository: push only to `amiheretheophilus/auwla`

| Remote | Repository | Use |
| --- | --- | --- |
| `origin` | `https://github.com/amiheretheophilus/auwla` | **The only repository.** Push here. CI runs here. |
| `memo-exp` | `https://github.com/snrraptopack/memo-exp` | Old, read-only. Its push URL is disabled on purpose. |

- **Never push to `snrraptopack/memo-exp`**, and never re-enable its push URL. That
  account has a billing lock, so GitHub Actions does not run there, and work pushed
  there is lost to the project.
- **Never touch `snrraptopack/auwla`.** It is an unrelated old project with the same
  name.
- The `gh` CLI is logged in to both accounts. `amiheretheophilus` must be the active
  one (`gh auth status`). If it is not, run `gh auth switch -u amiheretheophilus`.
  Do not switch to `snrraptopack`.
- Remotes are local git config, not part of the repository. If yours differ from
  the table, set them to match before pushing.

## Work in progress

- The compiler is being rewritten on branch `compiler-rewrite`. The design is in
  `wiki/compiler/`, with one page per group of related files.
- JSX+ authoring is being explored on `prototype/jsx-plus`. `dx.md` holds the
  design discussion; `wiki2/` maps the prototype, decisions, checks and next slice.
  Keep new syntax work in the separate `packages/jsx-plus` package. It normalizes
  extended syntax and calls the compiler's public API. Do not mix prototype
  implementation into the compiler or runtime sources, create a second reactive
  compiler, or rebuild existing refs. DX-31 clarifies package placement while
  retaining DX-28's existing-pipeline behavior. DX-34 lets this branch change
  the compiler where `.auwla` interop needs it, recorded in `wiki2/status.md`
  for later reconciliation with `compiler-rewrite`.
  Read `wiki2/spec/README.md` before changing syntax: its grammar, syntax model,
  semantics, diagnostics and conformance fixtures define the working draft.
  Revise provisional rules explicitly with their fixtures instead of inventing
  language behavior during implementation.
  Prototype grammar and plan choices are revisable as evidence arrives. Keep
  accepted user direction distinct from provisional experiments and implemented
  behavior. Start with `wiki2/status.md`, not the rewrite's next unchecked phase.
- `wiki/rules.md` holds the user's ground rules. Every change must satisfy them.
- Everything about a compiler concept goes on its `wiki/compiler/` page and in
  its feature folder: rules, cases to test, known bugs. JSX+ concepts instead use
  their `wiki2/` page, linking to existing compiler behavior rather than copying
  it. Update both owning pages when a change crosses that boundary.
- The project is named auwla (renamed from memoized-dom on 2026-11-26). Packages are `@auwla/*`,
  messages start with `auwla:`, and what the browser receives uses the short `aw` prefix
  (`data-aw-*`, `x-aw-*`, `/_aw/live`, `aw_*`), since it is sent with every page. Generated
  files go in `.auwla/`, and companion outputs are named `App.aw.tsx`.

## How to work

- Edit files with your editor tools (Read, Edit, Write). Do not edit files with Node,
  Bun, Python, `sed`, other scripts or shell redirection when the editor tools can make
  the change, which is nearly always: any change that needs reading the code, a
  judgement or a different edit per place.
  - The one exception is a purely mechanical change repeated across many files, such
    as the same import rewritten in hundreds of files, where editing each by hand
    would cost far more and add nothing. There a one-off script is the right tool.
  - Keep that script outside the repository, and make it do only the mechanical
    part. Read its whole diff (`git diff`) before committing, and make every change
    that needs judgement by hand with the editor tools.
- The user's machine is slow and low on memory. Do not run the full root suite
  locally as a routine check; run the files you changed. The user allowed it for the
  Phase 10 acceptance work (`wiki/decisions.md`, 2026-11-06). Root tests import `dist`, so
  rebuild the package first (`bun run --cwd packages/<name> build`).
- `packages/compiler` tests import `src` directly and need no build.
- Test locally first: `bun check`, the touched feature's unit tests, and the case
  files a change affects. Only batches that are slow here (minutes, not
  milliseconds) go to GitHub Actions, started by hand:
  `gh workflow run compiler.yml --ref compiler-rewrite -f suite=<all|cases|reference|generators|unit>`.
  Use it at a phase exit or after changing shared machinery, not after every
  edit. Details: `wiki/compiler/testing.md`, "Where tests run".
- Type-check with `bun check` (in a package, or `bun check -p <tsconfig>`). It reports
  the same errors as `tsc` in under a second. Do not use `bunx tsc`.
- Benchmarks live in `bench/`. Run them locally only to check their correctness
  gates; the user times them on another machine.
- Commit and push after each finished step, to `origin`.
- Review code thoroughly and run relevant checks before pushing. The user's
  latest instruction (2026-11-11) is to stop using sub-agents to conserve tokens;
  this supersedes their earlier request for another-agent reviews.
- Keep new compiler work in a concept folder, including its tests. Use
  readable helpers, expanded blocks and explanatory comments, as requested.
- **Compiler first** (`wiki/rules.md`, rule 17). Build logic goes in the compiler
  (`src/project`, `src/server`), never in `packages/vite`, the Bun plugin or the CLI, so the
  tools cannot drift apart. A plugin only connects the compiler's result to its tool: it writes
  the files the compiler generated, resolves, serves and watches. When a fix seems to need new
  logic in a plugin, put that logic in the compiler and call it from the plugin.
