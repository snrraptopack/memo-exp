# Requests and waiting

**Folder:** `features/sources/`

A **source** is a value that arrives later: `$fetch(url)`, `$read(promise)`, a GET server function, or a function
of the program that returns one. The author uses it as if the data were there. The compiler finds everything that
is computed from it and makes that wait.

```js
const user = $fetch('/me');
const name = user.name.toUpperCase();   // waits for user
return <p>{name}</p>;                   // shows the pending policy until then
```

## Rules

**What is a source**

- `$fetch`, `$read`, `$track` and `$forms` need no import. A local name hides them.
- A server function that isn't GET is an *action*, never a source: rendering must not change anything. Calling one
  while a component or a module is set up is an error.
- A request in a module is made when it is first used, once for each app or server request.
- A `null` address sends nothing. The data is `null` at once, and the status stays `idle`.

**What waits**

- A derived value, a place on the page, an effect, an early `return` that reads it, and a request whose address
  needs it.
- Only what runs. In `'Hi ' + (signedIn ? user.name : 'guest')` nothing waits while nobody is signed in. The same
  for `if`, `switch` and `&&`. Inside a loop each turn may choose differently, so the loop waits for all it reads.
- A statement that passes a value to an unknown call may change it, so the value waits for that statement until it
  was seen not to. Texts and numbers can't be changed, so they don't wait.
- A handler never waits. It reads the values JavaScript has; reading a source before it is there is a warning.
- `$track(user).pending` reads the status and doesn't wait.
- A value the user wrote before the data came keeps what was written.

**What the page shows**

- The nearest `Group` says what to show while waiting (`pending`) and after a failure (`error`). Each place waits
  on its own.
- A request follows what it reads, edited in place or not: `filter.page++` asks at the new address for
  `$fetch('/rows/' + filter.page)`. An edit of a part it doesn't read, `filter.note = 'x'`, doesn't ask.
- What was loaded stays while it is asked for again, also when the address changed. The newest request wins.
- A component with `suspend` is prepared off the page and shown as a whole. Its refs and effects run once it is
  shown. If one of its requests fails, the prepared part is kept, and only that request is asked for again.
- A failure with no `error` policy leaves the page as it was. It is reported once, and asked for again after 1, 2
  and at most 30 seconds, or when the network is back. A server throws.
- An answer equal to the data that is there changes nothing (`packages/data/src/same-data.ts`).

## How it works

A computation that can't run yet gives a **marker** in place of its value, which names what it waits for. Nothing
is thrown.

| What is emitted | What it does |
| --- | --- |
| `readSourceValue(x)` | The data of `x`, or `x` itself if it is no request |
| `whenSourceInputs(inputs, run)` | A *guard*: runs the code if its inputs are there, and gives a marker if not |
| `presentSourceValue(x)` | Shows the value, or the policy of its `Group` |
| `retainSourceValue(…)` | A declaration's own request, moved to another address when its inputs change |
| `retainedPathInput(x, keys)` | Such an input: the part that is read, or the object with the method or getter that is used. An object counts as changed when it was edited since (`mutatedSince`) |

All of them leave any other value as it is.

| File | What it does |
| --- | --- |
| `classify.ts` | What is a source, and which reads mean its data, its status, or only pass it on |
| `plan.ts`, `dom.ts` | A component's declared requests |
| `flow-plan.ts`, `flow-dom.ts` | Waiting along the author's code: guards, branches, patterns, `Group`, `suspend` |
| `fold-inputs.ts` | What each guard asks for |
| `reach.ts`, `reach-helpers.ts` | Which values can be a request or a marker at all |
| `places.ts`, `origins.ts` | Parts of values, and where a name gets its value |
| `delivery.ts` | The smaller `$fetch` |
| `actions.ts` | Actions called in the wrong place |

In `packages/data/src/`: `source-readiness.ts` (guards), `source-presentation.ts` (`Group` and `suspend`),
`source-scope.ts` and `asking.ts` (who owns a request), `source-effects.ts`, `transparent.ts` (reads).

A reader follows either the status or the data, so starting a refresh doesn't run what reads only the data. A
component that reads some fields of the data hears only of those ([read fields](optimize.md#read-fields)).

## Where readiness is emitted

A guard costs bytes and time, so it is written only where a value can be a request or a marker. `reach.ts` proves
where, over the whole program. Facts only grow until nothing new is found:

- which names may hold a request or a marker;
- which functions may return one, and which may wait;
- whether code we don't know may hold one, or may run a function that waits. If so, every value from unknown code
  may be one, and the whole app gets guards. Most of the rules below exist to keep these two from being set for
  nothing.

Code that runs outside every render sets neither: event listeners, `ref` callbacks, effects, form actions, timers,
`mount`, a route's lazy loader, and the server's own code. A module in which nothing can wait skips all of this.

`entries` says which modules can be used from outside. Every other export is called only from the program, so its
calls are known. A build tool must list every module it loads itself. `eval` and `with` keep everything.

To find a bug in the proof: `reach-random.dom.test.ts` compiles random programs with it and without it, and
compares the pages.

### Parts of values

A request can be inside something: props, an object, a list, a rest. "Can a request stand at `left.two`?" is
answered by going back from the code that reads it to where the value was put in, through names, patterns, copies,
array methods, returns and the attributes of each element. `places.ts` says which part of the whole a name is.

- It asks for one of two things: a request or a marker, which a guard needs to know, or a request alone, which
  decides about `readSourceValue`.
- A name inside a literal is read there: `{ user }` holds the data, not the request.
- "Yes" stays. "No" stays until there is a new fact.
- A page gets what its route element passes, so `import()` of a page opens nothing.
- Two lists joined (`[...a, ...b]`) hold what their data holds.

### Names and paths

**A path is read as a name is.** In `<Card count={count} />`, `props.count` is the request, as `count` is. Where the
code uses it, it is read through. Where it only moves on, it stays what it is: it gets a name, is returned, is
given to a component or to `$track`, or a member of it is read.

### What is shown by itself

Everything that the page shows by itself has its own guard and policy: a JSX child, what a component returns, and
in `{open ? <Form /> : user.name}` each value that an arm gives.

### Requests made where they are used

In `<p>{$fetch('/me').name}</p>` the request has no name, and the code runs again after the answer. So the component
or module that asks keeps what it asked for (`asking.ts`), and gets the same one when it asks for the same again, a
failed one too. A new try comes from `retry`, a handler, an effect, or a new component. `cache: false` and
`$read(load())` ask each time; give such a request a name.

### A branch asks only for what is not settled

`row.id === edit.id ? edit.name : row.name` asks for `edit` once. Where the test waits, what the arms need is asked
after it. A guard lists all it needs before it looks, so a test that it has to run asks for its own inputs.

### Callbacks of array methods

`rows.map((row) => …)` is followed like a call of our own function: it waits where its callback does, and nowhere
else. `reduce` is unknown code. The row's own guard needs no second look when nothing in it waits by itself.

### An app with server functions

One server function must not make every component wait. So: the facade of a `post` function is an action and not a
source; places beside a loaded value are compiled as in any component; a loaded list is printed from its values;
and an element whose attributes wait has one guard for all of them.

### What a package can bring

A package can bring a request in only if it, or something it depends on, uses `@auwla/data`. The project reads
that from the installed `package.json` files (`makesNoSources`).

### Reads the compiler cannot name

`queries[tab].name`, `map.get('user').name` and `sources[0]().name` reach a request by a path nobody can list. The
read then throws an error that carries the request, and the guard catches it and waits. Any other error goes on.
Statements that build values wait the same way, and so does the test of a condition.

**What is unwrapped must also be guarded**, by the same question, or a read throws with no one to catch it.

### A value handed on whole

`board = result`, `return result` from a form's action, and `optimistic({ source: [notes] })` pass the request itself
on. So do the arguments of the functions of `@auwla/data/internal`.

### Refreshing a promise

`refresh()` of `$read(promise)` makes the promise again. If a `const` of the same function names it, its initializer
runs again. A promise from elsewhere refreshes as itself.

### A resource the author holds

`createDataRuntime().$fetch(url)` gives the resource itself, and `.status` is the resource's. The call is marked
(`markExplicitResource`), so nothing reads through it. A place that reads its `.data` still follows it.

## Delivery

A module whose `$fetch` calls only load, with no body, gets a smaller function. In an app with no server it is
smaller still, as it restores no server data. One call that needs more, or any other use of `$fetch`, keeps the
public one for that module.

## What must stay cheap

Most guards wait for nothing, and on a phone JavaScript is interpreted. So on that path every question is a field
or a set read in place, and nothing is captured in closures. The best guard is none.

A file's readiness depends on other files. An edit that changes these facts compiles every file they reach again
(`factsOf`, `project/incremental.ts`).

## Tests

`tests/cases/sources*.test.ts`, by topic: requests where they are used (`asked`), conditions (`chosen`,
`conditions`), comparisons (`compared`), parts and paths, rows, reads without a name (`unnamed`), failures nobody
shows (`unshown`). `tests/generator/sources.test.ts` prints each random program twice, with its data arriving late
and with it there from the start; both must end on the same page.

The reference (`tests/reference/sources.ts`, `readiness.ts`, `preparation.ts`) keeps its own requests and waits by
its own rules. It doesn't know `Map`s, class instances, live data or `page()`.

## Where to add things

- A new kind of source: `classify.ts`.
- A new way to get at a part of a value: `places.ts` for a pattern, `#holdsAt` in `reach.ts` for an expression.
- A new place where the page shows a value: `show` or `choose` in `flow-plan.ts`.

## Known bugs

- **A pattern inside the pattern of the props, on something that waits**: `function Card({ box: { name } })` with
  `box={request}`. JavaScript takes it apart before there is a guard, so it stays blank or throws.
  `const { name } = props.box` in the body works. To close it, write the pattern as that declaration.
- **A default that reads a request**: `function Card({ user, name = user.name })`. It throws while the request
  loads. The same change closes it.
- **A request from a function, used as a value itself**: `{get('count') + 1}` with
  `const get = (key) => $fetch('/' + key)`. A name for it works: `const count = get('count')`.
- **`$read(load())` in the markup** makes another promise each time the render runs, and asks without end. A
  declaration asks once.
