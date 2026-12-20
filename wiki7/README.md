# Universal components

Branch `prototype/universal-elements` starts from `main` at `f0454a68`.
This is a design draft dated 2026-12-20. No renderer has been added.

## What you write

**Option B** gives Auwla built-in components with PascalCase names. Write
`<View>` and `<Text>` directly in a `.auwla` file without UI imports or
platform checks. Lowercase `<view>` and `<text>` keep their SVG meaning.

```tsx
export function Greeting({ name }: { name: string }) {
  return (
    <View>
      <Text>"Hello, {name}"</Text>
    </View>
  )
}
```

The author chooses a container and a text label. The project supplies the
target. A web build could use a block and a span. A Lynx build could use its
own view and text elements. Changing `name` should update the existing label
on either platform.

## Decisions

| Status | Direction |
| --- | --- |
| Chosen | Built-in universal components such as `<View>` and `<Text>`, without imports. |
| Chosen | Keep platform behavior separate so another renderer can be added later. |
| Chosen | Preserve existing HTML and SVG behavior. |
| Proposed | Local and imported components take precedence over built-ins with the same name. |
| Proposed | Start with web and Lynx. Explore mobile and desktop hosts using the same Lynx renderer. |
| Open | How a project opts in, which additional components to include, and the exact event and styling API. |

## Reading order

1. [Components and types](elements.md) covers a counter, proposed props and name conflicts.
2. [Renderer boundaries](renderers.md) explains which decisions belong to the target and how to keep host APIs separate.
3. [Prototype plan](plan.md) lists the first checks and what remains unverified.

Use the existing [Auwla authoring rules](../wiki2/syntax.md) and
[project ground rules](../wiki/rules.md). The examples illustrate the proposal.
They do not establish support in the current editor or build.
