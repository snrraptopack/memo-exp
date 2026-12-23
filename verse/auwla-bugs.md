# Bugs in core Auwla

Found while building the native target, but not part of it: each one happens in a normal web app too. They
are kept here to be fixed on `main`. Once one is fixed there, remove its section.

## Calling a method on something large is slow, and slower the more it holds

**What happens.** A component calls a method the compiler does not know, and Auwla walks everything the
receiver and the arguments hold, twice, to see whether the call changed any of it. A store with 64 small
records in it took 2 to 5 ms for each call in Lynx's engine on a PC. A page that makes 35 such calls took half
a second for each press, and longer on a phone. Two forms of it, both of which the docs show or suggest:

```auwla
// 1. A store with methods. Each call walks all of `journal`.
for (const day of month) {
  <Orb mood={journal.page(day).mood} />
}

// 2. An array from a getter. Each `filter` walks every page, before and after.
const days = journal.all;
const counts = WEATHERS.map(({ mood }) => days.filter((page) => page.mood === mood).length);
```

**How it was measured.** In [Dusk](../examples/dusk/README.md), with 64 pages kept, one press on a month's
arrow. The function names are the source's, in `packages/runtime/src/mutation.ts`:

| | Before | With the work kept out of the component |
| --- | --- | --- |
| calls of `reachableFrom` | 27,113 | under 1,200 |
| calls of the function that lists an object's fields | 11,698 | 500 |
| the press, with a timer on every function | 526 ms | 58 ms |

A browser's engine is far quicker at this: the same press took about 120 ms in Node.

**Why.** Each call takes a snapshot of everything reachable from its receiver and arguments, and `check`
takes another when it ends. The work follows the size of the data, not of what the method touches, and
nothing is shared between two calls in the same render, though nothing was written between them.

**Ideas, none of them tried.** Keep the snapshot for the next call in the same render when no write came
between. Or skip it for a method of the program's own class that the compiler can read and see to be free of
writes, such as `page(day)` above.

**Until then.** Read fields in a component, and work out what screens show when the data changes. Dusk's
[journal.ts](../examples/dusk/src/journal.ts) is plain data with functions beside it for this reason.

## `$track(room)` in an effect that made the room starts the effect again, forever

**What happens.** An effect opens a connection and tracks it. The connection opens, its status changes, and the
effect runs again: it closes the connection and opens another, whose status changes too. It never ends.

```ts
$effect(() => {
  const room = joinPresence();
  const connection = $track(room);     // the effect now depends on the status

  const pinger = setInterval(() => {
    if (connection.status === 'open') void room.send('ping');
  }, 30_000);

  return () => {
    clearInterval(pinger);
    room.close();
  };
});
```

**How it was measured.** Kasa has this, in a function its effect calls (`src/lib/presence.ts`), where it does not
look like part of an effect. One tab of Chrome opened 336 sockets in 9 seconds with 0.1.3, and 328 with 0.1.4.
With the status read in the timer instead, it opened one.

**Why.** Each part does what it should: an effect runs again when what it read has changed. Reconnecting after a
drop is a different thing, works by itself, and has no part in this.

**Ideas, none of them tried.** Warn in development when an effect tracks a connection that the same run of it
made: that can only start it again. Or do not count such a read as something the effect depends on.

**Until then.** Read the status where it is used, `if ($track(room).status === 'open')` in the timer, and not in
the effect's own code.

## `revalidate` does not ask the server again after the first load

**What happens.** `restoreState` takes answers with `revalidate: true`: show this, and get a new one. While a
server's page is taken over that works. Restored later, the answer shows and no request follows, and the source says
`refreshing` for good.

```ts
runtime.restoreState({ formatVersion: 1, sources: [{ …, snapshot: { status: 'success', data, revalidate: true } }] });
runtime.$fetch('/inbox');   // shows `data`, and asks nothing
```

A live source is fine: it opens its connection either way.

**Why.** In `packages/data/src/restoration.ts`, `start` ends with
`entry.start(force || reconnectLive || descriptor.stream === 'page')`. For such an answer that is `start(false)`,
which returns at once where there is data. The path for a page being taken over calls `start(true)`.

**An idea, not tried.** Count a restored success with `revalidate` as a reason to force it.

**Until then.** The native page offers its answers as part of a stream and ends the stream, which does start them
(`packages/universal/lynx/saved-data.ts`).

## Looking for edits goes through elements, node by node

**What happens.** `editedBelow` (`packages/runtime/src/mutation.ts`) goes through everything an object holds, to see whether some of
it was edited. `reachableFrom`, in the same file, stops at elements and handles (`isHandle`); `editedBelow` does not. So an object
that holds a `ref` has the whole element looked at.

**Where it shows.** Not in a browser, whose elements have no fields of their own to go through. On the native target one `ref` in Kasa's
chat led to about 9,860 objects, at every check. The native nodes now hide their fields (`hideFields` in
`packages/universal/lynx/native-tree.ts`), which ends it there. Anything else that a `ref` may hold still has it.

**An idea, not tried.** The same `isHandle` check in `editedWithin`.

## A page is worked out again when a value comes back the same

**What happens.** A read that is asked again, or a live value the server sends on connecting, makes everything that uses it run
again, also when the answer is the one already shown. In Kasa's chat of 70 messages every row then runs, and no element changes.

**Where it shows.** In a browser it takes some milliseconds. Lynx has no compiler for JavaScript on its main thread, so it took 0.3 to 1.1 s
each time, three to five times for each chat opened (Lynx on Linux, 22 December 2026). A large part of it went to
`packages/data/src/source-readiness.ts`, which checks for each value of each row whether its source is ready.

**Ideas, not tried.** Compare a new answer with the one shown before publishing it. Skip the readiness checks for a row whose
sources are all settled.

## A page that is left ends, so a tab is built again each time

This is a decision more than a bug. A phone's own apps keep the pages of their tabs, so going back to one is immediate. Auwla ends
the page's component as its route is left, and builds a new one on the return: 1.5 to 2 s for Kasa's list of chats in Lynx on Linux. To put
back a finished page takes Lynx 7 ms.

**What it would take.** A way to keep a route's page while another is shown, for example in the layout that holds the tabs. Then to
decide: whether its effects and live connections rest meanwhile, whether its data is asked for again on the return, and how many pages are
kept. The native target can already take a whole page out and put it back (`putAway` and `takeBack` in `native-tree.ts`).

## Adding one

Say what happens, with the smallest example that shows it, what was expected, and where it was checked. Then
why and where, as far as it is known, and what was not tried.
