# Lynx renderer experiment

The [Lynx experiment](../experiments/universal-lynx/package.json) keeps its
Lynx dependencies outside the Auwla workspace. The build uses Auwla to
compile the shared [Counter.auwla](../packages/universal/tests/fixtures/counter/Counter.auwla)
fixture. Rsbuild bundles that output with the native host code, and
Lynxtron loads the bundle.
The experiment uses [Lynx's Element API](https://lynxjs.org/next/guide/scripting-runtime/main-thread-runtime)
for views, text, event registration and cleanup. The toolchain follows the
[vanilla Lynx example](https://www.npmjs.com/package/%40lynx-example/vanilla).

## Run on Windows

Use Bun and Node 24 for this experiment. The pinned Lynx script runtime
declares support through Node 24. On a fresh checkout, install the workspace
and build its runtime first.

```powershell
bun install --frozen-lockfile
bun run --cwd packages/runtime build
```

Run the native build and smoke test from the repository root.

```powershell
npm --prefix experiments/universal-lynx ci
npm --prefix experiments/universal-lynx run build
npm --prefix experiments/universal-lynx run smoke
```

`npm --prefix experiments/universal-lynx start` opens the counter in a
desktop window. The smoke test uses Lynxtron's windowless mode and checks
results returned by the engine. See the [LynxWindow options](https://lynxjs.org/lynxtron/api/%40lynx-js/lynxtron/interface.lynxwindowconstructoroptions).

## What the experiment verifies

Windows 11 x64 with Lynxtron 0.0.34 renders the first frame. The smoke test
invokes the registered callback directly from Lynx's main thread. It reads
back the native text nodes after updating them, checks the other counter's
state, exercises the disabled and disposed states, and mounts a fresh counter.
`textRetained: true` confirms that the compiled counter updated the
existing raw text node. Both targets display two counters with the same
labels, maximum count and Increment controls.
The Node host receives the result through the
[Lynxtron bridge](https://lynxjs.org/lynxtron/learn/communication-between-node-and-lynx).

The native adapter unit test checks that disposal removes the tap listener
and that a callback already held by the caller has no effect. Physical
pointer input, keyboard activation, accessible roles, Android and iOS are
pending. Synthetic Element API events did not reach the listener in the
windowless session. The smoke command prints `Lynx counter results` and exits
with code `0` after the checks pass. Lynxtron can still log extension, timing
and thread shutdown messages during a passing run.

The original smoke test also logged `DestroyLayoutNodeBeforeRemoveFromChildren`
when replacing the first counter. The experiment now flushes child removals
before removing their parent and checks that the replacement returns to
its original position. See the [layout cleanup in Lynx](https://github.com/lynx-family/lynx/blob/develop/core/renderer/ui_wrapper/layout/layout_context.cc).

## How the shared counter compiles

The web build uses the universal web profile. The native build resolves
the same unbound tags through the source-language hook. It feeds those
tags into Auwla's existing client compiler and selects a small
[Lynx runtime adapter](../experiments/universal-lynx/src/counter-runtime.ts).
The adapter creates Lynx elements from the compiled template, writes
native text and disabled state, and registers the compiled event handler
for a Lynx tap.

Auwla owns state, derived values and write batches on both targets. Each
Lynx instance executes its compiled handler in its own Auwla runtime
before the host flushes layout. PrimJS uses a local `queueMicrotask`
fallback for Auwla's recovery hooks. The compiler and runtime packages
have no Lynx dependencies.

The native adapter covers the template and event shapes used by this
counter. SVG stays in a browser compatibility test. Additional markup,
native accessibility and mobile behavior need their own checks.
