# State and derived values

Auwla uses ordinary JavaScript for state. **Both `let` and `const` can hold state
or derived values.** The compiler follows which values change and which other
values read them.

The usual JavaScript rules apply. You can reassign a `let` binding. A `const`
binding stays attached to the same value, and an object or array it holds can
still change. An array declared with `const` can be state when a handler calls
`push` on it. A `let` declared as `let doubled = count * 2` can be derived and
follow `count`.

## Where state lives

### In a component

A variable declared inside a component belongs to that copy of the component.
Two counters on the page count separately:

```tsx
export function Counter() {
  let count = 0;

  function increment() {
    count++;
  }

  return <button onClick=increment>"Count: {count}"</button>;
}
```

### In a module

A variable declared at the top of a module is shared by every component that
imports it. That's how you share state. A class works well when the state comes
with methods:

```ts
// tasks.ts
class TaskStore {
  tasks: string[] = [];

  add(title: string) {
    this.tasks.push(title);
  }

  get count() {
    return this.tasks.length;
  }
}

export const taskStore = new TaskStore();
```

```tsx
// Summary.auwla
import { taskStore } from './tasks';

export function Summary() {
  return <p>"{taskStore.count} tasks"</p>;
}
```

```tsx
// AddTask.auwla
import { taskStore } from './tasks';

export function AddTask() {
  function add() {
    taskStore.add('New task');
  }

  return <button onClick=add>"Add task"</button>;
}
```

Clicking "Add task" updates `Summary`, even though the two components know
nothing about each other.

## Derived values

A value computed from state is derived. It's recomputed when what it reads
changes. Destructuring works too:

```tsx
export function Address() {
  let address = { city: 'Tarkwa', region: 'Western' };
  const { city, region } = address;

  function move() {
    address = { city: 'Kumasi', region: 'Ashanti' };
  }

  return (
    <section>
      <p>"{city}, {region}"</p>
      <button onClick=move>"Move"</button>
    </section>
  );
}
```

### Calls in a derived initializer

An initializer can call a function. In `const matches = search(query)`, a
change to `query` runs `search(query)` again. `search` can call other functions
too.

```tsx
const cities = ['Accra', 'Kumasi', 'Cape Coast', 'Tamale'];

function normalize(text: string) {
  return text.trim().toLowerCase();
}

function search(text: string) {
  const query = normalize(text);
  return cities.filter(city => normalize(city).includes(query));
}

export function CitySearch() {
  let query = '';
  const matches = search(query);

  function updateQuery(event: InputEvent) {
    query = (event.currentTarget as HTMLInputElement).value;
  }

  return (
    <section>
      <label for="city-query">"City"</label>
      <input id="city-query" value={query} onInput={updateQuery} />
      <ul>
        for (const city of matches) {
          <li key={city}>city</li>
        }
      </ul>
    </section>
  );
}
```

Type `c` and the call returns `Accra` and `Cape Coast`. `normalize` runs as
part of that call, and the list follows `matches`. The same initializer works
with `let matches = search(query)` until a later assignment takes control of
`matches`. See [Changing a derived value](#changing-a-derived-value).

### Statements in the body run again

Derived values don't have to be one expression. Loops and `if` statements in the
component body run again when what they read changes:

```tsx
export function Order() {
  const items = [
    { name: 'Rice', price: 30, quantity: 1 },
    { name: 'Oil', price: 45, quantity: 2 },
  ];

  let total = 0;
  for (const item of items) {
    total += item.price * item.quantity;
  }

  let shipping = 10;
  if (total > 100) {
    shipping = 0;
  }

  function addRice() {
    items[0].quantity++;
  }

  return (
    <section>
      <p>"Total: {total}"</p>
      <p>"Shipping: {shipping}"</p>
      <button onClick=addRice>"Add rice"</button>
    </section>
  );
}
```

Clicking "Add rice" runs the loop again, and then the `if`, so both `total` and
`shipping` stay correct. Write the logic as you would anywhere else.

### Functions that read state

You can also call a function from the markup. The page updates when anything the
function reads changes:

```tsx
export function Basket() {
  const items = [{ name: 'Tea', price: 12 }];

  function total() {
    let sum = 0;
    for (const item of items) {
      sum += item.price;
    }
    return sum;
  }

  function addCoffee() {
    items.push({ name: 'Coffee', price: 20 });
  }

  return (
    <section>
      <p>"Total: GH₵ {total()}"</p>
      <button onClick=addCoffee>"Add coffee"</button>
    </section>
  );
}
```

## Changing a derived value

A derived value follows its inputs until a handler, timer or callback assigns it.
From then on, it keeps what was assigned. This makes the common "editable copy"
pattern work with no extra code:

```tsx
export function NameField({ saved }) {
  let draft = saved;

  function updateDraft(event: InputEvent) {
    const input = event.currentTarget as HTMLInputElement;
    draft = input.value;
  }

  return (
    <label>
      <input value={draft} onInput=updateDraft />
      <span>"Draft: {draft}"</span>
    </label>
  );
}
```

`draft` starts as `saved`. Once the user types, `draft` holds what they typed,
even if the parent later passes a different `saved`.

If you want the field to reset when the parent passes a new value, write to the
prop itself instead of a copy:

```tsx
export function NameField({ name }) {
  function updateName(event: InputEvent) {
    const input = event.currentTarget as HTMLInputElement;
    name = input.value;
  }

  return (
    <label>
      <input value={name} onInput=updateName />
      <span>"Name: {name}"</span>
    </label>
  );
}
```

A prop you assign keeps your value only until the parent passes a different one.

## Objects, arrays, `Map` and `Set`

Change them in place. Methods like `push`, `splice`, `sort`, `Map.set` and
`Set.add` all update the page:

```tsx
export function Votes() {
  const votes = new Map([
    ['Jollof', 0],
    ['Waakye', 0],
  ]);
  const voters = new Set<string>();

  function vote(dish: string, voter: string) {
    votes.set(dish, votes.get(dish)! + 1);
    voters.add(voter);
  }

  return (
    <section>
      <ul>
        for (const [dish, count] of votes) {
          <li key={dish}>"{dish}: {count}"</li>
        }
      </ul>
      <p>"{voters.size} people voted"</p>
      <button onClick=(() => vote('Jollof', 'Ama'))>"Ama votes Jollof"</button>
    </section>
  );
}
```

Replacing the whole value works too: `items = [...items, newItem]`. Use whichever
reads better.

### Derived copies

A copy made from state is derived like any other value. You can change the copy,
and your change shows until the original changes. Then the copy is made again:

```tsx
export function Scores() {
  const scores = [70, 95, 82];
  const ranked = [...scores].sort((a, b) => b - a);

  function addScore() {
    scores.push(88);
  }

  function dropLowest() {
    ranked.pop();
  }

  return (
    <section>
      <p>scores.join(', ')</p>
      <p>ranked.join(', ')</p>
      <button onClick=addScore>"Add 88"</button>
      <button onClick=dropLowest>"Drop lowest"</button>
    </section>
  );
}
```

"Drop lowest" removes `70` from `ranked` only. "Add 88" then changes `scores`, so
`ranked` is rebuilt from it: `95, 88, 82, 70`.

## Keeping the first value with `$snapshot`

Sometimes you need what a value was at the start, for an undo button or a
"you have unsaved changes" check. `$snapshot` reads a value once and never
follows it:

```tsx
export function EditTitle() {
  let title = 'Quarterly report';
  const original = $snapshot(title);
  const changed = title !== original;

  function updateTitle(event: InputEvent) {
    const input = event.currentTarget as HTMLInputElement;
    title = input.value;
  }

  function undo() {
    title = original;
  }

  return (
    <section>
      <input value={title} onInput=updateTitle />
      if (changed) {
        <button onClick=undo>"Undo changes"</button>
      }
    </section>
  );
}
```

`original` stays `'Quarterly report'`. `changed` still follows `title`, so the undo
button shows as soon as the title is edited.

`$snapshot` is available everywhere without an import. Use it as the whole
initial value of a variable: `const original = $snapshot(title)`. It can't be
used inside a larger expression.

## Values that never change

A variable your code never changes costs nothing. Auwla sees that it's constant
and writes it into the page once, with no update code.
