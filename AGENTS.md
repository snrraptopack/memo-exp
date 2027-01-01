# Instructions for coding agents

Read this file first, then [wiki/README.md](wiki/README.md), which says which page covers what you are
changing. [wiki/rules.md](wiki/rules.md) holds the ground rules; every change must satisfy them. The
user's latest instruction wins over anything written here.

## Repository

- Push only to `origin`, `https://github.com/snrraptopack/memo-exp`, with the `snrraptopack` account
  (`gh auth status`). Remotes are local git config: if yours differ, set them before pushing.
- **Never touch `snrraptopack/auwla`.** It is an unrelated old project with the same name.
- `amiheretheophilus/auwla` is an old copy. Do not push to it.
- Work happens on `main`. Commit and push after each finished step.

## Where things go

- **Compiler first** (rule 17). Build logic goes in the compiler (`packages/compiler/src/project`,
  `src/server`), never in `packages/vite`, the Bun plugin or the CLI, so the tools cannot drift apart.
  A plugin only connects the compiler's result to its tool.
- New compiler work goes in a concept folder (`src/features/<concept>`), with its tests beside it.
- `.auwla` syntax lives in `packages/jsx-plus` only. It turns `.auwla` into TSX and calls the compiler's
  public API. Read [wiki/language/spec/](wiki/language/spec/README.md) before you change syntax, and change
  the rule, its fixtures (`packages/jsx-plus/tests/spec/`) and the code together.
- Native work is in `packages/universal`. **Before you change a setting of Lynx's engine (`PAGE_CONFIG`,
  `TEMPLATE_CSS_OPTIONS`) or take a new version of Lynx or Lynxtron, go through every step in
  [wiki/native/style-engines.md](wiki/native/style-engines.md)**, on a phone and on the desktop.
- Names: packages are `@auwla/*`, messages start with `auwla:`, and what a browser receives uses the short
  `aw` prefix (`data-aw-*`, `x-aw-*`, `/_aw/live`, `aw_*`), since it is sent with every page. Generated
  files go in `.auwla/`.

## Wiki and docs

- A concept has one page in `wiki/`. Change it in the same commit as the code. It says how the code is
  now: no history, no dates, no progress log. Git keeps the history.
- Something not done yet goes in [wiki/open-work.md](wiki/open-work.md), and leaves it when done.
- `docs/` is for the people who use Auwla, and is what auwla.dev shows. A change they can see updates it.

## How to work

- Edit files with your editor tools, not with scripts or shell redirection. The one exception is a purely
  mechanical change across many files: keep that script outside the repository and read its whole diff.
- Write readable code: named helpers, expanded blocks, and a comment where the reason is not obvious.
- The user's machine is slow and low on memory. Run the tests of what you changed, not every suite.
- Type-check with `bun check` (in a package, or `bun check -p <tsconfig>`), not `bunx tsc`.
- `packages/compiler` tests import `src` and need no build. Root tests and some packages import `dist`:
  rebuild the package first (`bun run --cwd packages/<name> build`).
- Slow compiler suites run on GitHub, started by hand, one at a time:
  `gh workflow run compiler.yml --repo snrraptopack/memo-exp --ref main -f suite=<all|cases|reference|generators|unit|root>`.
  Use them after changing shared machinery. Details: [wiki/compiler/testing.md](wiki/compiler/testing.md).
- Run benchmarks in `bench/` locally only for their correctness checks; the user times them on another machine.
- Do not use sub-agents unless the user asks.

## Reviewing a change

- Start with the behavior callers rely on. Read the diff, the page of the concept and the entry point, and
  trace the value from the caller to what the caller can see.
- For an optimization, name what is skipped, moved or reused, and what must be true for that to be safe.
  Keep the general path where it is not proven.
- Build the smallest case that challenges that assumption, and run it on the code before and after, through
  the path users take. Compare with what JavaScript does when the old behavior may be wrong.
- For lifecycle changes, check what remains after a failure, a recovery and a teardown.
- A fixed regression gets its smallest reproduction as a test that fails before the fix.
- Report confirmed findings first: file, trigger, expected and actual result. Say what ran and what did not.
