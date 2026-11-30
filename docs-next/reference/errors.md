# Errors reference

Auwla accepts any valid JavaScript. It only stops the build for code that would
show the wrong thing without telling you, or that can't work. Each message says
how to fix it.

Messages start with `auwla:` and end with the file and position, like
`(./src/App.auwla:12:5)`. The examples below leave both out.

## Components

**A second parameter on a component**

```
<Row> is used as a tag, so it receives one props object and its parameters after
the first are always undefined. Write `function Row({ item, suffix })` to take
those props.
```

A component receives one props object. Destructure it.

**Showing the props object**

```
`value` is the whole props object of <Count>, so `{value}` shows
"[object Object]". To take the prop named `value`, write
`function Count({ value })`.
```

## Slots

| Message | Fix |
| --- | --- |
| `<slot> belongs inside a component` | Use `<slot>` only in markup a component returns |
| `a slot marker belongs on a direct child of a component` | Put `slot="name"` on an element directly between the component's tags |
| `a slot's name must be a static name of letters, digits, '_' or '-'` | Write the name as a plain string |

## Effects and snapshots

```
`$effect` must be called directly, as `$effect(() => …)`: the compiler replaces
that call, and there is no `$effect` value at run time.
```

The same applies to `$cleanup`.

```
`$snapshot(value)` must be the whole initializer of a declaration, as in
`const saved = $snapshot(value)`: the value it takes once is kept in that binding.
```

## Elements

```
<div> sets innerHTML and also has JSX children, and only one can be its content.
Use one or the other.
```

## Routes

| Message | Fix |
| --- | --- |
| `ambiguous routes '/a/:x' and '/a/:y' share '/a/:param'` | Two routes match the same paths. Rename or nest one |
| `a route element is keyed by its route; move key to an element inside it` | Remove `key` from the element with `route` |
| `route-to requires an anchor; use <a route-to="/path"> …` | Use `route-to` on `<a>`, or call `navigate()` in a handler |
| `an anchor using route-to must not also declare href` | Remove `href`. `route-to` writes it |
| `route-to references undeclared route '/nowhere'` | Link to a path one of your `route` attributes declares |

## Server

```
'#server/database' is server-only: client code cannot import it outside a
server-backed $routed callback
```

```
'../server/database' is in './server', which is server-only: client code calls
server functions through '#server-functions'
```

Browser code can't import server code. Call a server function instead.

```
Server function module export 'helper' must be created by define.function() with
one get, post, put, patch, delete, or websocket handler; only defined functions and
'middleware' may cross the client boundary
```

Move `helper` to another file in the `server` folder and import it from there.

```
GET server function parameter 'filter' must use one string, number, or boolean
query type
```

`get` arguments travel in the URL. Pass simple values, or use `post`.

```
define.function() requires exactly one HTTP method or websocket handler
```

Split the function into one per method.

## `.auwla` syntax

| Message | Fix |
| --- | --- |
| `Unexpected </div>; expected </p> to close <p>` | Close tags in order |
| `An undelimited attribute value must be one identifier; wrap other expressions in (...) or {...}` | Write `onClick=(() => go())` instead of `onClick=go()` |
| `` `let total` can't be declared in markup `` | Only a `const` can be declared in an `if` or `for` body: it's worked out again from what it reads. State goes before the `return` |
| `` `const total` can't be declared here `` | A declaration directly inside an element. Put it in the `if` or `for` body that uses it, or before the `return` |
| `` `return` can't be used in markup `` (also `break`, `continue`) | A `for` in markup repeats markup and an `if` chooses it. Filter the list before the `return`, or choose with `if`/`else` |
