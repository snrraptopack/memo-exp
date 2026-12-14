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
