# Components

**Folders:** `features/components/`, `features/props/`, `features/slots/`, `features/ids/`.

A component is a function used as a tag. It runs once for each place it is used, and its parts then update by
themselves.

## Files

| File | What it has |
| --- | --- |
| `features/components/plan.ts` | Which calls are components, and elements with spreads, which use the same ordered props |
| `features/components/dom.ts` | Emits the tag, attributes and spreads in source order, children, and a component used as a value |
| `features/props/classify.ts` | A component's parameters, each a `Prop` |
| `features/props/dom.ts` | Takes the props apart with the authored pattern, and takes new ones from the parent |
| `features/props/parameters.ts` | Errors for a second parameter, and for the whole props object shown as text |
| `features/slots/lower.ts` | Turns `<slot>` and `slot="x"` into props as the file is read |
| `features/ids/instance-id.ts` | `$id()` |
| `core/emit/component-key.ts` | The name of a component that is given at its definition |
| `runtime/src/components.ts` | Mounts compiled components, functions nobody compiled, and element names; props cells |
| `runtime/src/instance-id.ts` | The id of a use, as text |

## How a call works

- **A call is a value.** `<Label text={name} />` is shown by a slot, like stored markup. The same component with the same
  key stays and gets new props. Another component or key takes its place. Stored markup that is shown twice has two
  instances.
- **Any tag works:** `<Box>`, `<UI.Box>`, `<Tag>` where `Tag` is state or a prop, and a string such as `'h1'`. A name
  declared with the function takes the short way (`createCompiledValue`). Any other goes through
  `createComponentValue`.
- **A component read as a value** (`items.map(Row)`, `const Kept = Item`) is an ordinary function that gives markup
  (`componentValue`), with all its arguments. A call whose result nobody uses runs the setup only.
- Attributes and spreads are evaluated once, in source order, after the tag. `key` and `suspend` are taken out. Children
  written in the markup win over a `children` in a spread.
- **SVG or HTML** follows the place where the markup is shown, not a list of names. `foreignObject` starts HTML again.
- A component declared inside another is made with it, once.
- An entity is registered before its setup runs, as parents come before children. What its own places write while they
  are set up is kept, and settled when they are ready. A setup that fails is thrown away by the frame that began it
  (`scope.enterSetup`), without a `try` in the output.

[output.md](output.md#components) has the code that comes out.

## Props

- A prop that the component does not declare is fine, and unused.
- Each prop is reactive when the parent's expression is.
- **The child is asked field by field.** It goes by the fields it reads ([optimize.md](optimize.md)). A new value is
  written and its version raised. A value passed again counts only if an edit reached it since (`mutatedSince`). So an
  edit of 100 rows of 1,000 updates 100.
- A prop that the component assigned keeps that until the parent passes a different value.
- A name inside a parameter's type is not a prop (`isRuntimeBinding`).

### One props object

A component gets one argument, as in plain JavaScript: `function Count(props)` or `function Count({ value })`. Two
mistakes would show something wrong without failing, so they are errors:

- a second parameter on a function used as a tag: it is always `undefined`;
- the whole object shown as text, `function Count(value)` with `{value}`, which shows `[object Object]`. Only when nobody
  calls the function directly and nothing outside can.

A function that is only called, such as `items.map(Row)`, may take any parameters.

## Keys

- A key that is written first, with no spread and no second one, goes to the runtime by itself
  (`createKeyedComponent`). With one further prop whose whole use is known, its name and value do too
  (`createKeyedField`), and nothing is delivered when the value is the same and no edit came since.
- Anonymous functions and classes stay in the object they were written in, since their `name` comes from there.
- A call that is proven to have a stable outer node lets a list use that node as the row's edge.
- **A definition has a key too:** `defineComponent(App, "./App.tsx#App")`. Hot updates match a new definition by it, so it
  is a name and never a place: `#Card` for `function Card` and `const Card = () => …`, `#default` for
  `export default () => …`. Only a component without any name uses its place.

## Slots

Lowercase `<slot>` is the compiler's, never an element. It becomes props before anything else looks at the file, so its
content is followed like all markup.

- `<slot />` shows `children`. `<slot name="x" />` shows what the caller marked `slot="x"`, which is the prop `slot:x`. No
  prop can be written with that name.
- What is inside a `<slot>` shows when nothing was passed (`undefined`). `{false}` is content that shows nothing.
- The mark goes on a direct child of the component's call, or on all the elements of an expression there: of a `?:`, `&&`,
  `.map` or an `if` in `.auwla`.
- A `<slot>` written as a child of another component passes the content on. If there is none, the inner one shows its own.
- A slot may be used more than once, and beside `children`.
- Errors: a name that is not plain text, a mark that is not on a direct child, one expression with two slots, `<slot>`
  outside a component, and content for a slot that the component doesn't have.

## Instance ids

An id written in a component repeats when the component is used twice, and the second `<label for>` points at the first
input. `$id()` gives each use its own:

```tsx
function Field(props) {
  const input = $id();
  return <p><label for={input}>{props.label}</label><input id={input} /></p>;
}
```

- Ids written as text are never changed: code and CSS may look for them.
- It is the same on the server and in the browser. It comes from the component's place in the tree (`root/c0/c1`), where
  each owner counts its own children, and the call's number, as `aw…`.
- Each row that is a component has its own.
- `const id = $id()` at the top of a component is the only way to write it. Anything else is an error that says what to
  write.
- It is a constant, and costs no updates.

## Tests

`tests/cases/components*.test.ts`, the tests beside the files, `tests/generator/components.test.ts`,
`packages/runtime/tests/components.test.ts`, and `packages/vite/tests/ids-built.test.ts` for a built app in a browser.
