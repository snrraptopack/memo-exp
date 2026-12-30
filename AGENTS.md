# Instructions for coding agents

Read this file first. For JSX+ prototyping on `prototype/jsx-plus`, continue at
`wiki2/README.md` and its short reading order. For the compiler rewrite, continue
at `wiki/README.md`. Both tracks follow `wiki/rules.md` and the user's latest
instructions. Work not yet done across the tracks is listed in `FINALIZE.md`.

## Repository: push only to `snrraptopack/memo-exp`

| Remote | Repository | Use |
| --- | --- | --- |
| `origin` | `https://github.com/snrraptopack/memo-exp` | Active repository. The compiler rewrite is on `main`. |

- Keep `amiheretheophilus/auwla` as historical source. Push new work to `origin`.
- **Never touch `snrraptopack/auwla`.** It is an unrelated old project with the same
  name.
- Use the `snrraptopack` account for GitHub operations in this repository.
  Check it with `gh auth status`.
- Remotes are local git config, not part of the repository. If yours differ from
  the table, set them to match before pushing.

## Work in progress

Work starts from `main`: a short branch for each piece, a pull request, and the branch is deleted once
it is merged.

- The native target is on `main`: an app's HTML tags and CSS, run on Lynx.
  Start with `wiki7/README.md`.
  **Before you change a setting of Lynx's engine (`PAGE_CONFIG`, `TEMPLATE_CSS_OPTIONS`) or take a
  new version of Lynx or Lynxtron, go through every step in `wiki7/lynx-style-engines.md`**, on a
  phone and on the desktop. A switch that cured colors broke animations on phones, and was pushed.

- List reconciliation and the UIBench investigation are on `main`. Start with
  `wiki6/README.md`. Keep the compiler and JSX+ concept pages current alongside it.

- The compiler rewrite is on `main`. The design is in
  `wiki/compiler/`, with one page per group of related files.
- An architecture rework, "cost follows change", is on `architecture/write-barriers`. Its
  findings, plan, decisions and measurements are in `wiki3/`; start at `wiki3/README.md`.
- The server renderer rework, compiled server views with no string DOM, is on `main`.
  Its design, plan, audit and decisions are in `wiki5/`; start at `wiki5/README.md`.
- The browser devtools are on `main`, in `packages/devtools`, built with Auwla. The
  approved design, plan and decisions are in `wiki4/`; start at `wiki4/README.md`.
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

## Reviewing changes

- Start with the behavior callers rely on. Read the diff, the relevant spec or
  tests, and the normal entry point. Trace the value or lifecycle from the
  caller through the changed decision to what the caller can observe.
- For an optimization, identify what the compiler skips, moves, or reuses.
  Ask what must be true for that to preserve behavior. For example, a
  comparison returns a boolean, but a getter or coercion hook may already have
  kept the object. Keep the conservative path where the required fact is
  unproven.
- Build the smallest self-contained case that challenges that assumption. Pick
  inputs and ordering that distinguish correct behavior from the suspected
  bug. For request isolation, append to an initially empty list twice in one
  render and once in a fresh render. The counts should be `[1, 2, 1]`. For
  lifecycle changes, check what remains after failure, recovery, and teardown.
- Run the same case against the baseline and the patch through the path users
  exercise. Check the observable result. Use emitted code to explain a
  discrepancy, and a real production build when bundler behavior is in
  question. Compare against JavaScript semantics or the documented contract
  when the baseline may already be wrong.
- Run the relevant existing checks within the user's limits. Report confirmed
  findings first, with the file, trigger, expected result, and actual result.
  Say which checks ran and what remains unverified. When fixing a regression,
  put the smallest reproduction in the owning feature's tests and verify it
  fails before the fix and passes after.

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
  `gh workflow run compiler.yml --repo snrraptopack/memo-exp --ref main -f suite=<all|cases|reference|generators|unit>`.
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
