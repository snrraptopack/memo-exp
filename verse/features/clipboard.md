# Copy and paste

```ts
await navigator.clipboard.writeText('hello');
const text = await navigator.clipboard.readText();
```

Call them in a handler, when the person has pressed something. Android shows a short note when an app reads what was copied.
