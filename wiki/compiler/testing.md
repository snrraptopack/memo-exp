# Testing

**Folders:** `packages/compiler/tests/`; unit tests are next to the code they test.

## The idea

JavaScript itself says what is right. A test does not describe the compiler's output; it runs a program twice and
compares the pages:

1. on the **reference renderer**, which is simple and slow on purpose: after each step it calls every component
   again;
2. compiled.

After the first render and after each event, both pages must be the same. Where they differ, one of them is
wrong: when the reference disagrees with JavaScript or with a rule on these pages, fix the reference.

**The reference shares no code with the compiler.** A bug in shared code would be in both, and no comparison would
see it. It lowers TypeScript with TypeScript itself and has its own rules.

Each case runs in three ways, and all must agree:

| Way | What it is |
| --- | --- |
| optimized | As an app gets it |
| general | With `optimize: false`, which checks the optimizations |
| delivered | The server renders the page, and the browser takes it over. It must report no mismatch |

### What agreement cannot catch

Two wrong renderers can agree. So a case can state what it expects in `check(container, observation)`: known
texts, the same element as before, the order of calls. A bug once shared by both always gets one.

## Files

| Folder | What is in it |
| --- | --- |
| `tests/cases/` | One file for each wiki page, or several named `<page>.<topic>.test.ts` |
| `tests/harness/` | `behaves(name, case)` in `run.ts`, the types of a case, answers to requests, the page as text, packages of a case |
| `tests/reference/` | `transform.ts` turns a program into a reference program, `runtime.ts` runs it; the others are for sources, reads, closures, routes, slots |
| `tests/generator/` | Random programs: `program.ts` makes them, `print.ts` writes them as code |
| `tests/corpus/` | Programs that once failed. They run every time |
| `tests/delivery/` | A browser taking over a server's page, and the same page rendered with and without markers |
| `tests/scheduling.test.ts` | When updates run |

The memory a finished request or a removed component leaves is checked in `packages/runtime/tests`.

## Writing a case

A case is a program and a list of steps:

- an event, given to an element;
- `respond` and `rejectRequest` answer a request; `reject` fails a named `defer`;
- `{ advance: ms }` lets time pass, on fake timers;
- `modules` are more files, also under `./node_modules/<name>/`;
- `url` is where a program with routes starts.

An error inside an event handler fails the case. What both programs compiled to is in `tests/out/<case>/`.

A fixed bug gets the smallest program that shows it, as a case that failed before the fix.

## Running

In `packages/compiler`, with nothing to build first:

```sh
bun test src                          # unit tests
bun test tests/cases/handlers         # the cases of one page
FC_RUNS=200 bun test tests/generator  # more random programs
```

| Variable | What it does |
| --- | --- |
| `REFERENCE_ONLY=1` | Runs the reference alone: for writing a case |
| `COMPILED_ONLY=1` | Runs the compiler alone, with each case's `check`: while a new rule is not in the reference yet |
| `DELIVERED=0` | Leaves out the third way |
| `CASES=core,refs` | Which files `tests/delivery/views.test.ts` reads |
| `FC_RUNS`, `FC_SEED` | How many random programs, and which |
| `SAVE_CORPUS=1` | Keeps a failing random program in `tests/corpus/` |
| `CORPUS`, `CORPUS_SLICE`, `CORPUS_REPORT` | Runs the saved old programs, or a part of them (`replay.test.ts`) |

Use `--timeout 30000` on a busy machine.

## Where tests run

On your machine, run the tests of what you changed. After a change in shared machinery, run the suites on GitHub,
by hand and one at a time (a new run stops the one before it):

```sh
gh workflow run compiler.yml --repo snrraptopack/memo-exp --ref main -f suite=all
gh run list --repo snrraptopack/memo-exp --workflow compiler.yml --limit 1
gh run watch <id> --repo snrraptopack/memo-exp --exit-status
```

Suites: `all`, `cases`, `reference`, `generators`, `unit`, `root`. The `cases` job keeps its log and every case's
output for three days: `gh run download <id> -n cases-log`.

Other tests:

- **The other packages:** `bun run test` in the package. Root tests and some packages read `dist`, so build first.
- **In a browser:** `packages/vite/tests`. They look for Chrome, or the browser at `AUWLA_CHROME_PATH`. On Windows
  start them from PowerShell.
- **As installed from npm:** `bun run test:packed` packs every package, installs them in a new app and builds it.
  The `packed.yml` workflow does it too.
- **Speed:** `bench/`. A run on your machine checks that results are right; compare times on a quiet one.

## Acceptance

A change to the compiler is finished when its cases agree in all three ways, the saved programs in
`tests/corpus/` still run, and the suites of GitHub pass.
