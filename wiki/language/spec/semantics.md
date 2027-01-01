# Semantics

What each form means, given as the JSX it becomes. What that JSX does is [the compiler's](../../compiler/README.md) matter:
when it runs again, what stays on the page, when it is removed.

## Expressions (S-EXPR)

`<p>count + 1</p>` is `<p>{count + 1}</p>`. Children are evaluated in order. A call that gives a number shows it, as in JSX.

## Text and values (S-TEXT)

A text shows as it is; `<b>` in it is text. `null`, `undefined` and booleans show nothing, `0` shows `0`, and an array
shows its items.

### Values in a text (S-INTERP)

`"Count: {count}"` is `` `Count: ${count}` ``. So `null` in it shows as `null`, and markup can't stand in it.

## `if` (S-IF)

```auwla
if (ready) { <p>"Ready"</p> count + 1 } else { <p>"Waiting"</p> }
```

is `{ready ? <><p>Ready</p>{count + 1}</> : <p>Waiting</p>}`. Only the chosen block is evaluated. Without an `else` it shows
nothing.

## `for` (S-FOR)

```auwla
for (const task of visible) { <li key={task.id}>task.title</li> }
```

is `{Array.from(visible, (task) => <li key={task.id}>{task.title}</li>)}`.

- One element in the body is the row, and its `key` the row's key. Several children are one fragment per row, so use one
  element when rows can move.
- When the body is only an `if`, the chosen branch is the row, with its `key`.
- Each row has its own `task`, also for functions made in it.
- `await` and `yield` are errors in the body, as it is a function.

## `const` in a block (S-DECLARE)

A block's `const`s run each time the block is shown, before its children, and are seen only in it. In a loop each row has
its own. The block becomes a function that first declares and then returns the children.

A child written above a `const` can read it, which ordinary code couldn't.

## Lists (S-LIST)

`items.map((item) => <li key={item.id}>item.title</li>)` is an ordinary call. Rows and keys follow the rules of any JSX list.

## Refs (S-REF)

`ref={input}`, `ref=(input)` and `ref=input` are the same. The variable is declared as usual and gets the element
([refs](../../compiler/refs.md)).

## Attributes (S-ATTR)

`prop=(expression)` and `prop=name` have the value and the order of `prop={…}`. Neither waits for an event:
`onClick=(save())` calls `save` while rendering.

## One compiler (S-PIPELINE)

After this step a `.auwla` module is a `.tsx` module. It follows the same rules for state, waiting, errors and the server.
