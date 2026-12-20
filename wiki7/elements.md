# Elements and types

[Universal elements](README.md) are built in. A capitalized tag such as
`<Counter />` still refers to an ordinary component in scope.

## A counter

This draft uses `pressable` and `onPress` to explore activation. Both names
are provisional. The quoted children use [existing JSX+ syntax](../wiki2/syntax.md).

```tsx
export function Counter() {
  let count = 0
  const double = count * 2

  function increment() {
    count++
  }

  return (
    <view>
      <text>"Count {count}"</text>
      <text>"Double {double}"</text>
      <pressable onPress={increment} disabled={count >= 3}>
        <text>"Increment"</text>
      </pressable>
    </view>
  )
}
```

One activation changes both labels. The third activation leaves the labels
at 3 and 6 and disables the control. A fourth activation has no effect.
This should hold for a tap, a mouse click or keyboard activation on a host
that supports it.

## Proposed types

These types describe the props an editor would suggest. The names are local
to this sketch. App authors would write only the markup above.

```ts
interface UniversalElements<Child> {
  view: {
    children?: Child
  }
  text: {
    children?: string | number
  }
  pressable: {
    children: Child
    onPress: () => void
    disabled?: boolean
  }
}
```

`Child` is supplied by the target. The [current browser types](../packages/compiler/src/jsx-types.ts)
include DOM nodes in `JSX.Child`. A native project should be able to check
this interface without loading the DOM types.

Start with a single string or number in a label. Rich text, multiple text
children and formatting remain open. For this example the control takes its accessible name from
the label. Each renderer needs to preserve the button role, disabled state,
focus behavior and one activation per action.

The callback needs no platform event object. Passing a DOM mouse event or
a Lynx touch event into shared code would bind the author to that host.
Decide what extra information to expose when a concrete gesture needs it.

## Existing names

Auwla's [web element types](../packages/compiler/src/jsx/dom-types.ts)
already include SVG names through `SVGElementTagNameMap`. Both `view` and
`text` occur in SVG. A global replacement would change existing programs.

### Proposed starting rules

- Existing web projects keep their current types and output.
- An opted-in project recognizes universal elements in a shared UI context.
  Inside an SVG tree on the web, SVG keeps its meaning.
- A component used in multiple contexts must have an unambiguous meaning.
  Check this case before choosing how types are exposed to the editor.
- When a target lacks an element or prop, identify the target and highlight
  the authored tag or prop. Silently dropping a handler can leave a control
  that looks usable but does nothing.

The opt-in mechanism and the treatment of mixed HTML and universal markup
remain open. Ordinary HTML such as `<div>` never opts a file into native UI.
