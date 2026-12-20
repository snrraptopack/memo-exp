# Lynx renderer experiment

The [Lynx experiment](../experiments/universal-lynx/package.json) is a
standalone npm project. Its dependencies stay outside the Auwla workspace.
Rsbuild generates a Lynx bundle from TypeScript. Lynxtron loads that bundle.
The experiment uses [Lynx's Element API](https://lynxjs.org/next/guide/scripting-runtime/main-thread-runtime)
for views, text, event registration and cleanup. The toolchain follows the
[vanilla Lynx example](https://www.npmjs.com/package/%40lynx-example/vanilla).

## Run on Windows

Use Node 24 for this experiment. The pinned Lynx script runtime declares
support through Node 24. Run these commands from the repository root.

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

## Connect the Auwla compiler

The native counter uses explicit TypeScript updates to verify the host.
The existing web counter still compiles from `.auwla`. Its output imports
`@auwla/runtime`, writes directly to text nodes through `.data`, and
uses the browser template and component operations. A source-language
transform can choose component definitions. It cannot turn those browser
operations into native ones.

The next compiler experiment should start with one dynamic text binding.
Reuse the existing binding analysis and express the update through a
renderer operation. Compare that output through the web and Lynx
implementations before applying the same approach to events or component
lifecycle. Keep window creation and bundle loading in the host project.
The [current emission notes](../wiki/compiler/output.md) describe the
browser path.
