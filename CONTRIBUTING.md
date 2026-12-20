# Contributing to Auwla

Thanks for helping. This page says how to set up, where things are, how changes are
tested, and the rules every change follows.

**Questions** go in [GitHub Discussions](https://github.com/amiheretheophilus/auwla/discussions).
**Bugs and ideas** go in [issues](https://github.com/amiheretheophilus/auwla/issues/new/choose).
Please read the [code of conduct](./CODE_OF_CONDUCT.md) first.

## Set up

You need [Bun](https://bun.sh) 1.4.3 or later and Node 24.11 or later.

```bash
git clone https://github.com/amiheretheophilus/auwla.git
cd auwla
bun install
bun run build
```

## Where things are

| Folder | What it holds |
| --- | --- |
| `packages/compiler` | The compiler. Each concept has a folder in `src/features/` with its tests |
| `packages/jsx-plus` | The `.auwla` language: it turns `.auwla` files into what the compiler reads |
| `packages/runtime`, `data`, `router`, `server` | What compiled apps run on |
| `packages/vite`, `create-auwla`, `editor-vscode` | The Vite plugin and CLI, the project starter, the editor extension |
| `docs-next/` | The user docs |
| `wiki/` | How the compiler works: one page per concept in `wiki/compiler/`, and `wiki/rules.md` |
| `wiki2/` | The `.auwla` language: `wiki2/spec/` is its grammar, semantics and fixtures |
| `tests/` | Tests across packages, run against the built packages |
| `bench/` | Benchmarks |

## Test your change

Run what your change touches, not everything:

```bash
bun check                                   # types, in a package or at the root
bun run --cwd packages/<name> test          # one package's tests
bun test src/features/<concept>             # in packages/compiler: one concept
bun run lint
```

- `packages/compiler` tests import its source and need no build.
- The tests in `tests/`, `packages/vite` and a few others import the built packages.
  Rebuild what you changed first: `bun run --cwd packages/<name> build`.
- Browser tests need Chrome or Edge. Point them at it with `AUWLA_CHROME_PATH` and
  `PUPPETEER_EXECUTABLE_PATH`. Without one, they're skipped.
- The compiler's case files compare it with a reference:
  `COMPILER=next bun test tests/cases/<file>` in `packages/compiler`.
- If you touch lists or rendering, run the benchmark checks in `bench/`. A change must
  not make the output slower or larger.

## Prepare npm packages

From the repository root, build the workspace and open the release picker:

```powershell
bun run build
bun run release:pack
```

Choose the packages, include local dependencies if needed, and set the versions
for this release. The picker defaults to each package's public npm `latest` tag.
Enter a new version for each package you intend to publish. The command shows
the plan before it writes tarballs and prints each package as it packs. Use
`bun run release:pack --dry-run` to open the picker and only print the plan.

To set versions on the command line, pass package names with their release
versions. Use the versions chosen for the release in place of the examples below.

```powershell
bun run release:pack --dry-run --with-deps vite@0.1.4 runtime@0.1.4
bun run release:pack --with-deps vite@0.1.4 runtime@0.1.4
```

Use a folder name such as `vite` or an npm name such as `@auwla/vite`.
`--versions-from` takes precedence over npm for packages in that batch, and
explicit versions take precedence over both. Packages that have never been
published default to their workspace manifest version. `--all` selects all
public framework packages, including `auwla-create`. `--with-deps` also packs
local runtime and peer dependencies for a partial release. Pass a version for
each dependency you want to bump in the same batch.

The command uses Bun and the system `tar`. It packs the files each selected
package ships, including its existing `dist/` build and any source files included
by its package manifest. It creates a folder such as `pack-2026-12-07-0` under
`.auwla/releases/`, or under the directory passed to `--out`. Additional batches
on the same day get `-1`, `-2`, and so on. Workspace dependency ranges and the
`auwla-create` starter use the same version plan, including npm defaults for
packages outside the selected batch. Workspace manifests and the lockfile keep
their development versions.

To release the starter on its own, reuse the framework versions from a batch
you've already published:

```powershell
bun run release:pack auwla-create@0.1.0 --versions-from .auwla/releases/pack-2026-12-07-0
```

Inspect and test the tarballs before publishing. The publish command lets you pick
a release folder, prints the upload plan, and asks before publishing:

```powershell
bun run release:publish --dry-run
npm login
bun run release:publish
```

Pass the folder path to select a batch directly. The publisher checks each new batch's
tarballs against its `release.json`. The command publishes to public npm
with the `latest` tag by default. Pass `--tag next` to select that tag. It checks that
the batch or npm supplies the required Auwla dependencies, publishes `auwla-create`
last, and skips byte-identical uploads when you resume a partially published batch.
Test installation once the batch is available. Auwla app deployments from this
repository can continue to use the local workspaces.

## The rules

These come from [`wiki/rules.md`](./wiki/rules.md), which has the full list and the
reasons.

- **Ordinary JavaScript works.** The compiler accepts every valid JavaScript
  expression, and its effect shows on the page. A compile error for valid code is a
  bug. What the compiler can't prove, it handles conservatively instead of refusing.
- **No `try`/`catch` in generated code.**
- **Logic goes in the compiler.** The Vite plugin, the Bun plugin and the CLI only
  connect the compiler's result to their tool, so they can't drift apart.
- **Every fix has a test** that fails without it. Don't change a failing test to make
  it pass; fix the code.
- **No cost in speed or size.** Check the benchmark gates when you touch hot code.
- **Language changes start in the spec.** A change to `.auwla` syntax updates
  `wiki2/spec/` and its fixtures first, then the code.
- **Docs move with the code.** A change people can see updates `docs-next/`. A
  compiler change updates its page in `wiki/compiler/`.

## Pull requests

- One change per pull request, with its tests.
- Say what was wrong or missing, what you changed, and how you tested it.
- Keep code readable: named helpers, and a comment where the reason isn't obvious.
