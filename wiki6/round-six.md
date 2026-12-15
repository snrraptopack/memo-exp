# Component creation and ownership

Start with `a303f9bd`. In a compiled `Leaf({data})` returning
`<li>{data.label}</li>`, the parent retains the component's props cell.
The child registers its entity before setup, enters a build frame, creates
the text binding and registers its cleanup. A later prop change or hidden
read can still schedule this child independently. Removing the entity based
on the apparent simplicity of the markup would lose that behavior.

## Empty reads

The [browser check](../bench/ui-bench/check.ts) uses a getter on the leaf
label, separate from the list key. It observes the current frame without
capturing a scope or subscribing to state. On the 5 by 5 by 5 tree it
observed **125 distinct dependency frames before and one after**. There
are still 125 independent leaf bindings and 157 cleanup callbacks across
the application. All 125 leaves survived prepending a sibling.

The [site emitter](../packages/compiler/src/core/emit/sites.ts) selects a
small handle for an ordinary dynamic binding. Its registry belongs to the
application that created it. Each evaluation still runs in a tracking
frame. An empty read returns that frame to one spare slot per application
after restoring the enclosing computation. Nested calls have independent
frames. A read, write, edit or saved scope keeps the frame with the site.
An abandoned evaluation never returns a frame to the spare slot. A later
reactive getter subscribes normally, even if the first read was empty.
List refresh can preserve dependencies across runs and keeps its full
collector. Effects and memos keep their existing collectors too.

The write batch binds its stable callback at first use. Passing the batch
to the site lets a leaf that never writes or subscribes avoid that bound
function. Rebuild runtime and compiler together for `createSiteComputation`.

Run `bun bench/ui-bench/check.ts` after building the runtime. The ownership
tests cover nested and restored frames, abandoned reads and same-id
applications. The component DOM test changes a plain prop to a reactive
getter and back, alongside an unchanged sibling.

## Mount and recovery

The [component runtime](../packages/runtime/src/components.ts) previously
created two functions per compiled child to update props and dispose the
subtree. The methods now live on `ComponentEntry`. The instance owns only
the nodes, id, props cell and comparison mode. A test first confirmed that
the functions differed across two mounts of one captured value. The two
mounts now share both methods, and updating or disposing one still leaves
the other independent. Direct call arguments, JSX props, native tags
and hot replacement keep their existing behavior.

Setup used to create another function per registered component solely
to unregister an unfinished subtree. The compiler now calls
`scope.enterSetup(entity)`. Recovery reads the entity from the frame,
in the application that owns it. A retry can reuse the id before queued
recovery runs. Only a matching entity object can be unregistered.
Ordinary updates have no unfinished entity. Custom abandonment callbacks
still work through `scope.enter(callback)`. The scope reads its application
from its existing build store.

For 125 compiled leaf mounts this removes 250 entry method allocations
and 125 setup callbacks by construction. This count excludes the root and
branch components and makes no assumption about whether a leaf subscribes.
Every leaf still owns its cleanup, props and update function.

## Local comparison with a303f9bd

Edge 159 ran the two builds in opposite orders on the second pass. Each
store passed all 96 UIBench checks. The table reports the geometric mean
of the case medians in milliseconds. Only the 18 cases shown were timed
under the upstream scheduler.

| Group | Cases | Class before → after | Setter before → after |
| --- | ---: | ---: | ---: |
| Table render | 4 | 3.700 → 4.137 | 3.907 → 3.770 |
| Tree render | 5 | 6.354 → 6.132 | 5.953 → 5.606 |
| Table clear | 4 | 2.149 → 2.151 | 2.171 → 2.286 |
| Tree clear | 5 | 4.210 → 3.844 | 4.120 → 4.500 |

Tree creation improved modestly in this comparison. Table creation and
tree clearing changed direction with the store. A separate synchronous
replay of 500 leaves and a 100-row table also gave conflicting results.
The setter's two current replay passes differed by 70%. There is no
reliable overall timing gain from these samples.

In a separate setter profile of 500 leaves, 453 samples landed under
the update. The largest self costs were `cloneNode` (24%), `registerEntity`
(15%) and `insertBefore` (14%). `beginSite` and opening the build frame
each took about 1%. Registration also connects the child to the parent's
teardown set and attaches preparation state. Any further change there
must preserve both operations and the observable component id.

```powershell
bun bench/ui-bench/run.ts --baseline=a303f9bd --warmup=2 --iterations=6 --filter='/render'
bun bench/ui-bench/run.ts --baseline=a303f9bd --warmup=1 --iterations=4 --filter='/removeAll'
bun bench/ui-bench/run.ts --source --profile --store=setter --focus='tree/\[500\]/render' --rounds=85
```

The targeted checks passed 164 runtime tests, 396 compiler tests and 45
integration tests. Both packages built. The browser check covered both
authoring syntaxes with optimization enabled and disabled.

## Registration and disposal follow-up

The external [round five comparison](round-five.md#external-comparison-reported-after-round-six)
stops at `a303f9bd`. The following local measurements start at `76dda6ab`.

Registration supplies the entity depth, preparation owner, registry entry
and parent link before any child setup. A public entity can have accessors
and the registered parent can be replaced. Keep the registry lookup and
the identity check on recovery. A source profile of the setter clearing
500 leaves found 40% of 186 self samples in `removeChild`, 13% in
`unregisterSubtreeInState` and 11% in `removeOwnedNode`. The removal
path checks where cleanup left each row before detaching it.

One avoidable cost is independent of the row count. The disposal hooks
exist across applications. After a first application used cleanup,
unregistering one plain entity in a fresh application created three
extension stores for cleanup, computation owners and component mutation
roots. The same test now creates zero. The first shared-only edit also
leaves the component root index absent. Shared bindings still receive
notifications before, during and after a component watches their data.

The first implementation checked the size of each registry on every
disposal. The setter ran slower in four paired passes. Those size checks
were removed from disposal. The final version only looks up existing
stores and leaves the registration order unchanged.

| Nine upstream clear cases, ms | Class | Setter |
| --- | ---: | ---: |
| `76dda6ab` | 3.127 | 3.488 |
| Existing stores only | 3.339 | 3.055 |

This is a short Edge comparison with two warmups and six measured
iterations per case, then the reverse build order. Results varied by pass
and store. The reproducible result is the avoided allocation in a fresh
application. No overall UIBench improvement is established.

## External comparison of 884e67cb and a303f9bd

The benchmark machine ran 30 iterations per build in each of three
alternating rounds. These are the medians of the three rounds in ms.
Each arrow runs from `a303f9bd` to `884e67cb`.

| Group | Class | Setter |
| --- | ---: | ---: |
| Tree render | 2.40 → 2.16 | 2.34 → 1.94 |
| Table render | 1.75 → 1.66 | 1.76 → 1.65 |
| Table filter | 0.29 → 0.27 | 0.26 → 0.25 |
| Table clear | 1.07 → 1.05 | 0.98 → 1.03 |
| Tree clear | 1.88 → 1.83 | 1.76 → 1.82 |

Tree creation improved by 10% and 17%, consistent with the separate
full-suite passes. The smaller table creation improvement is less certain.
Filtering and clearing stayed within the variation between rounds.
The overall JS measurements over 96 cases were 0.47 → 0.45 ms for the
class and 0.41 → 0.42 ms for the setter. The overall changes are within
noise. All checks passed, with unchanged DOM counts and list repros.
The benchmark machine did not run full-render mode this time.
