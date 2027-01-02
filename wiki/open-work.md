# Open work

What is known and not done. An item leaves this page when it is done. Bugs of one compiler concept are on
that concept's page under "Known bugs" ([sources](compiler/sources.md#known-bugs),
[state and derived](compiler/state-and-derived.md#known-bugs)), and the gaps of native apps are in
[native/limits.md](native/limits.md) and [native/speed.md](native/speed.md).

## Bugs

- **An effect that tracks a connection it made runs forever.** `const c = $track(joinRoom())` in an effect:
  the connection's status changes, the effect runs again, closes it and opens another. Each part is right by
  itself. Either warn in development, or do not count a read of what the same run made. Until then, read the
  status where it is used: in the timer or callback.
- **An edit of an object in a private field does not show.** `this.#data.x = 5` and `this.#data.push(1)` in a
  method report only the inner object, which nothing outside can reach. Replacing the field shows.
- **An edit through a call on a chosen object does not show:** `(first ? a : b).self().n++`.
  `callChainRoot` (`features/handlers/plan.ts`) follows calls of a name, not of a choice.
- **A package that edits state during setup can lose a later edit.** `lib.keep(rows[0]);
  const d = lib.poke(rows[1].n)`, where `poke` edits the row it kept: `d` counts as building `rows`, so a
  later `rows[1].n++` makes `rows` again.
- **A library's function kept on the program's object hides an edit,** when that library also edits itself in
  the same call.
- **Editing a request's data in a component's body fails while it loads:** `const got = $fetch('/r');
  got.rows.push(x)` throws `UnresolvedDataReadError`. The statement would have to run once for each answer
  (`planInputs`, `features/sources/flow-plan.ts`).
- **A class that names itself, in yuku.** Inside `class Store { static self() { return Store; } }` the name is
  the class's own binding, and yuku resolves it to the module's. It matters only if the module's `Store` is
  assigned again, which TypeScript reports.

## Limits we accept

Each has a reason, and a way for the program to say what it means.

- **Uncompiled code that edits data on its own time.** A package keeps a list and pushes to it later, in a
  timer of its own: the page shows it when that state next updates. Watching for it would mean comparing all
  such data all the time. `rows = rows` says it by hand.
- **An edit in a plain function that only an unknown call could cause** does not compute its values again. So
  does JavaScript.
- **An iframe loads again when the server's page differs from the program's and its place has to change.** Nodes
  of a page that is the same stay where they are ([delivery](compiler/delivery.md)). No script can move an iframe
  without the reload.
- **A conversion the source never names.** A text is taken as converting without the program's code when no
  module names `toString`, `valueOf` or `Symbol.toPrimitive`. A hook installed under a name made at run time
  is missed, and the text stays as it was. Proving each value would cost about 1.2 kB in every app
  (`core/resolve/conversions.ts`).
- **A known method name is trusted across modules.** A class in another file with its own `slice` that edits
  its receiver is not seen. One in the same file is.
- **A program's own function put in place of a built-in iterator, and direct `eval` in the arguments of a
  foreign call,** are not followed.

## Speed and size

- **Incremental builds.** A hot update compiles the whole program. Only the changed module and what depends on
  it should be, with the same output as a full build.
- **What every page shares.** About 33 kB compressed for a list app. The two ways of writing lists
  (`render-value.ts`, `row-list.ts`) hold 3 to 4 kB that could be one; long error texts are 1.8 kB; fewer first
  files save about 3 kB.
- **One changed field of an answer runs every reader of the answer.** Follow the fields that are read, as
  for an object of the program's own, or skip a row whose values are as they were.
- **A check that chooses between pages stays in the first file.** `user === null ? <SignIn /> : <Inbox />` in a component
  beside `App` loads its pages with the route, but is itself in every first page: about 0.5 kB compressed each. A module
  for each, as `route-modules.ts` prints them, would take it along where it reads nothing of its module but imports.
- **A page starts to load at the click.** Its code could load when the pointer comes over the link or a finger touches it,
  and its data right after, where its `$routed` only reads.
- **A parent's `$routed` holds its child's back,** also where it can't turn the visitor away. The compiler could tell which
  ones never redirect, answer or fail on purpose, and run those beside the child's.
- **Less code for each component.** Readiness of requests is about a quarter of what is emitted.

## Server and hosts

- **Results are JSON.** `Date`, `Map`, `Set`, `BigInt` and `URL` do not cross as themselves. In development a
  `Map` or `Set` fails with a message. It must not slow plain JSON or break live patches.
- **A deployed check of Vercel:** live reads and a change on different instances with a real bus, and the
  planned end of a stream. Local tests cover both.
- **Rooms on several processes.** On Bun and Node a WebSocket room lives in one process.
- **Tests with failures:** two processes behind a random balancer with one killed every few seconds, a host
  that cuts streams at 10 s, a database that goes away, slow answers, half-open sockets, a full disk.
- **A long run:** 24 hours of a real app under load, memory flat.
- **A real Redis server** with `redisBus`. Postgres has been tried on Neon.
- **A security review** by someone outside.
- **An interactive server page that ships only its interactive parts** ([server](compiler/server.md)).

## Tools

- pnpm on Linux and macOS, and the browser tests in Firefox and WebKit.
- A formatter for `.auwla`.
- The runtime's trace calls in development output, for the DevTools (a skipped test in
  `packages/vite/tests/cli.test.ts`).
- A testing package for app authors: show a component or visit a route, with server functions answered.
- The whole site as static files from its routes, with a 404 file.

## Ideas

Nothing here is accepted. Each needs a real screen that wants it first.

- **`bind` on your own components:** `<Switch bind={bike.lights} />` for the pair `value` and `change`. To
  decide: the names of those props, how more than one value is bound, and whether the types say enough. Today
  it is an error (JPX1021); a real `<input bind=…>` inside the component does most of it.
- Prepare a page when its link is hovered or focused.
- Rate limits, signed session cookies with several secrets, and environment variables checked at the start.
- A form that must not run twice: the same submission gets the first answer.
- Server results kept between requests, and one call for many rows.
- A value for everything below a component: a theme, tabs, a menu. Then unstyled accessible parts.
- Hide a tab and keep its state; streamed parts shown in order.
- A click before the code has loaded waits for it, if its bytes are worth it.
- Third-party scripts that wait for idle or view.
- Long lists in a browser that make only what is in view, as native apps do.
- Typed bodies of GET server functions as objects, nested middleware.
