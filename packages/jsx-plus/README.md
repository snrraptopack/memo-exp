# @auwla/jsx-plus

The `.auwla` language: TypeScript with markup, for [Auwla](https://auwla.dev) apps.

```auwla
export function Todos() {
  <style>
    li { padding: 8px; }
  </style>

  let text = '';
  const todos: { title: string; done: boolean }[] = [];

  function add() {
    todos.push({ title: text, done: false });
    text = '';
  }

  return (
    <form @submit.prevent=add>
      <input bind=text placeholder="What needs doing?" />

      if (todos.length === 0) {
        <p>"Nothing yet."</p>
      }

      <ul>
        for (const todo of todos) {
          <li>
            <input type="checkbox" bind={todo.done} />
            todo.title
          </li>
        }
      </ul>
    </form>
  );
}
```

- Text is in quotes, and `{…}` inside it shows a value.
- `if`, `else` and `for` go straight in the markup.
- `@event` takes modifiers such as `.prevent`, `.enter` and `.debounce(300)`.
- `bind` joins a field and a variable, both ways.
- A `<style>` belongs to its component.

**You don't install this yourself to build an app:** [`@auwla/vite`](https://www.npmjs.com/package/@auwla/vite) reads
`.auwla` files with no setup. Add it as a development dependency for type checks, as the starter does. With TypeScript
7.1:

```json
{
  "compilerOptions": {
    "jsx": "preserve",
    "types": ["@auwla/jsx-plus/types"]
  }
}
```

```bash
npx tsc --noEmit --runExternalCode
```

The **Auwla** extension for VS Code uses the same checks.

- [Writing `.auwla` files](https://auwla.dev/docs/auwla-files)
- [Styling](https://auwla.dev/docs/styling)
- [Getting started](https://auwla.dev/docs/getting-started)
