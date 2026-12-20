# Lynx renderer experiment

The [Lynx experiment](../experiments/universal-lynx/package.json) keeps its
Lynx dependencies outside the Auwla workspace. The build compiles the same
[App.auwla](../packages/universal/tests/fixtures/counter/App.auwla) and
[Counter.auwla](../packages/universal/tests/fixtures/counter/Counter.auwla)
as the web demo. Rsbuild bundles that output with the native host code and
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

## Try the same bundle on Android

After building, serve the bundle on a network both devices can reach.

```powershell
npm --prefix experiments/universal-lynx run preview -- --host 0.0.0.0 --port 3000 --strict-port
```

Install Lynx Explorer using the [official Android quick start](https://lynxjs.org/guide/start/quick-start.html).
In **Enter Card URL**, use `http://<your-PC-LAN-IP>:3000/counter.bundle`.
In the standard Android Studio emulator, use `10.0.2.2` for the host.
Increment the first counter to 3 and the second to 1, then tap **Toggle first
counter** twice. The first should return to zero, advance to 1 on the next
tap, and leave the second at 1. Bundle delivery was checked on Windows.
Running it in an Android host is pending.

## What the experiment verifies

Windows 11 x64 with Lynxtron 0.0.34 renders the first frame. The smoke test
invokes the registered callback directly from Lynx's main thread. It reads
back the native text nodes after updating them, checks the disabled state,
and toggles the first counter off and on using the compiled app handler.
`textRetained: true` confirms that the compiled counter updated the
existing raw text node. The first counter returns to zero and accepts one
increment while the second keeps its existing view and count.
The Node host receives the result through the
[Lynxtron bridge](https://lynxjs.org/lynxtron/learn/communication-between-node-and-lynx).

The native adapter unit test checks that disposal removes the tap listener
and that a callback already held by the caller has no effect. Physical
pointer input, keyboard activation, accessible roles, Android and iOS are
pending. Synthetic Element API events did not reach the listener in the
windowless session. The smoke command prints `Lynx counter results` and exits
with code `0` after the checks pass. Lynxtron can still log extension, timing
and thread shutdown messages during a passing run.

The adapter flushes child removals before removing their parent on a live
page. When the host is closing, it releases controls and logical nodes and
lets Lynx tear down its layout. The smoke test checks the replacement's
position in the actual native tree. See the [layout cleanup in Lynx](https://github.com/lynx-family/lynx/blob/develop/core/renderer/ui_wrapper/layout/layout_context.cc).

## How the shared counter compiles

The web build uses the universal web profile. The native build resolves
the same unbound tags through the source-language hook. It feeds those
tags into Auwla's existing client compiler and selects a small
[Lynx runtime adapter](../experiments/universal-lynx/src/counter-runtime.ts).
The adapter creates Lynx elements from the compiled template, writes
native text and disabled state, and registers the compiled event handler
for a Lynx tap.

Auwla owns state, derived values, conditional regions and component
cleanup on both targets. The Lynx page uses one Auwla runtime. Its
[native tree](../experiments/universal-lynx/src/native-tree.ts) represents
comments and fragments in JavaScript and attaches only actual native nodes
to the layout. PrimJS uses a local `queueMicrotask`
fallback for Auwla's recovery hooks. The compiler and runtime packages
have no Lynx dependencies.

The native adapter covers the template and event shapes used by this app.
Moving already attached native nodes is outside the experiment. SVG stays
in a browser compatibility test. Additional markup, native accessibility
and mobile behavior need their own checks.
