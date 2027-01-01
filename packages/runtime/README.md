# @auwla/runtime

The small library that compiled [Auwla](https://auwla.dev) code runs on, in the browser and on the server.
It has no dependencies. An app's own code uses it in one place, to put the app on the page:

```ts
import { mount } from '@auwla/runtime';
import { App } from './App.auwla';

mount('root', App);
```

`mount` takes an element or its `id`, and returns an object with `unmount()`. Where the server rendered the
page, it takes that page over instead of making it again.

Everything else here is for the compiler's output. A bundler keeps only the parts an app uses.

- [Getting started](https://auwla.dev/docs/getting-started)
- [Runtime reference](https://auwla.dev/docs/reference/runtime)
