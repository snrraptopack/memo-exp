# @auwla/compiler

The [Auwla](https://auwla.dev) compiler. It takes ordinary TypeScript with markup, in `.auwla` or `.tsx` files, and
gives back JavaScript that updates only the parts of the page that changed. There is no virtual DOM.

```auwla
export function Counter() {
  let count = 0;
  return <button @click={count++}>"Count: {count}"</button>;
}
```

`count` stays a plain variable. The compiler sees what reads it, and writes the code that updates those places.

**You rarely install this yourself.** [`@auwla/vite`](https://www.npmjs.com/package/@auwla/vite) uses it for you. Use it
directly to connect another build tool, or to compile in a browser.

## Use it from your own tool

```ts
import { compileModules } from '@auwla/compiler';

const output = compileModules({
  './App.auwla': appSource,
  './cart.ts': cartSource,
}, { entries: ['./App.auwla'] });

output['./App.auwla']; // JavaScript
```

Give it all the modules that import each other, so that it can follow a value from one to the next.

The same package has `auwla`, a plugin for Bun's bundler. `@auwla/compiler/browser` has the same `compileModules` for a
page or a worker, and answers with either the output or a list of errors with their places:

```ts
import { compileModules } from '@auwla/compiler/browser';

const result = await compileModules({ './App.auwla': source });
if (result.ok) show(result.output['./App.auwla']);
else showErrors(result.diagnostics);
```

- [How Auwla works](https://auwla.dev/docs/how-it-works)
- [Compiler API reference](https://auwla.dev/docs/reference/compiler-api)
- [Errors](https://auwla.dev/docs/reference/errors)
