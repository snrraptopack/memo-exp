# Universal components

Branch `prototype/universal-elements` starts from `main` at `f0454a68`.
The web prototype and its TypeScript content mapper live in
`packages/universal`. Both demos compile the same
[App.auwla](../packages/universal/tests/fixtures/counter/App.auwla) and
[Counter.auwla](../packages/universal/tests/fixtures/counter/Counter.auwla).
Each screen shows two independent counters and a toggle for the first one.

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
target. The web build uses `div` and `span` and updates the label when
`name` changes. The Lynx implementation can choose its own native elements.

## Decisions

| Status | Direction |
| --- | --- |
| Chosen | Built-in universal components such as `<View>` and `<Text>`, without imports. |
| Chosen | Keep platform behavior separate so another renderer can be added later. |
| Chosen | Preserve existing HTML and SVG behavior. |
| Implemented on web | Local and imported components take precedence over built-ins with the same name. |
| Proposed | Start with web and Lynx. Explore mobile and desktop hosts using the same Lynx renderer. |
| Prototype | A Vite project opts in with `languages: [universalWeb]`. `Pressable` exposes a provisional `onPress` callback and `disabled` prop. |
| Prototype | The TypeScript mapper checks built-in props and offers attribute completion in configured projects. |
| Open | Additional components, shared styling and completion for partial built-in tag names. |

## Run the counter

From the repository root, with workspace dependencies installed, run

```powershell
bun run --cwd packages/universal/tests/fixtures/counter vite
```

Open the local URL Vite prints. Press **Increment** on either counter.
Its count stops at 3 and its double stops at 6. Press **Toggle first counter**
twice to remove the first counter and mount it at zero. The second counter
keeps its state and position. The [Windows desktop demo](lynx.md) uses the
same app. The SVG compatibility case lives in a separate
[web regression fixture](../packages/universal/tests/fixtures/counter/WebChecks.auwla).

The counter's `tsconfig.json` enables the universal TypeScript mapper. Build
the JSX+ tooling once after a fresh checkout and run the checker with

```powershell
bun run --cwd packages/jsx-plus build
bun run tsc -p packages/universal/tests/fixtures/counter --runExternalCode
```

## Reading order

1. [Components and types](elements.md) covers a counter, proposed props and name conflicts.
2. [Renderer boundaries](renderers.md) explains which decisions belong to the target and how to keep host APIs separate.
3. [Prototype plan](plan.md) lists the first checks and what remains unverified.
4. [Lynx experiment](lynx.md) covers the Windows smoke test and the compiler boundary.

Use the existing [Auwla authoring rules](../wiki2/syntax.md) and
[project ground rules](../wiki/rules.md).
