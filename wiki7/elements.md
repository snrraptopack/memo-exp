# Components and types

[Universal components](README.md) use PascalCase. The built-in names are
`View` and `Text` in this draft. Authors can still define their own components.

## A counter

This draft uses `Pressable` and `onPress` to explore activation. Both names
are provisional. The quoted children use [existing JSX+ syntax](../wiki2/syntax.md).

```tsx
export function Counter() {
  let count = 0
  const double = count * 2

  function increment() {
    count++
  }

  return (
    <View>
      <Text>"Count {count}"</Text>
      <Text>"Double {double}"</Text>
      <Pressable onPress={increment} disabled={count >= 3}>
        <Text>"Increment"</Text>
      </Pressable>
    </View>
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
interface UniversalComponentProps<Child> {
  View: {
    children?: Child
  }
  Text: {
    children?: string | number
  }
  Pressable: {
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
children and formatting remain open. In this example the label supplies
the accessible name. Each renderer preserves the button role, disabled state,
focus behavior and one activation per action.

The callback needs no platform event object. Passing a DOM mouse event or
a Lynx touch event into shared code would bind the author to that host.
Decide what extra information to expose when a concrete gesture needs it.

## Existing names

Lowercase tags keep the [current web element types](../packages/compiler/src/jsx/dom-types.ts).
For example, `<svg><text>"Map"</text></svg>` still draws an SVG label.
Capitalization makes that distinction explicit in the source.

### Rules for the web prototype

| Source | Meaning |
| --- | --- |
| `<View />` with no local binding | Auwla's built-in container |
| `<Text>"Map"</Text>` with no local binding | Auwla's built-in label |
| `<Text />` after `import { Text } from './ui'` | The imported component and its own props |
| `<View />` inside a function with a parameter named `View` | The parameter, with normal type checking |
| `<UI.Text />` | The component on `UI` |
| `new Text("Map")` in browser code | The DOM constructor, subject to normal JavaScript scope |

Only listed names in component tag position get the built-in fallback.
Local declarations and imports win even when their props are invalid.
Report that error against the author's component. An unknown name such as
`<Veiw />` keeps the usual missing-name diagnostic.

The browser already defines `Text`. The built-in meaning applies only to
markup, so `new Text("Map")` still uses the browser constructor. A project
opts in at the build entry. The generated TSX carries the prop types and the
source origin. The universal mapper uses the same component definitions
for prop diagnostics and attribute completion. Configure the mapper through
`contentMappers` in the project's TypeScript settings.
