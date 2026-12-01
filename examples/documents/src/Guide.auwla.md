import { Counter } from './Counter.auwla';

export const initial = 2;

# Reactive state

The counter starts at **{initial}**. Press the button to see its count and the
derived value update together.

<Counter start=initial />

## How the counter works

The `double` value follows `count` because its initializer reads it.

```ts
let count = start;
const double = count * 2;
```
