# @auwla/language-service

Underlines [Auwla](https://auwla.dev)'s own errors in `.tsx` files as you type, such as a link to a page that
doesn't exist, and offers fixes.

It is a TypeScript editor plugin, for TypeScript 5.7 to 6:

```json
{
  "compilerOptions": {
    "jsx": "preserve",
    "jsxImportSource": "@auwla/compiler",
    "plugins": [{ "name": "@auwla/language-service" }]
  }
}
```

Choose the workspace's version of TypeScript in your editor.

**A project with `.auwla` files doesn't use this.** It needs TypeScript 7.1, which has no plugins yet. There, the Auwla
extension for VS Code checks `.auwla` files, and the same errors in `.tsx` files show when you build.

| Option of the plugin | |
| --- | --- |
| `"preferConst": false` | Don't suggest `const` for a `let` that never changes |
| `"compilerDiagnostics": false` | Don't show the compiler's errors |
