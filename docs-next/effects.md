# Effects

Use `$effect` **inside a component or at module scope, outside any component**.
A component effect follows that component's lifetime. A
[module-level effect](#effects-outside-components) can follow shared state
changed from anywhere in the app and keep running across navigation.

Use an effect when a browser API or external system needs to follow your state,
such as `localStorage`, a timer, a WebSocket, or a chart library. Computed values
and markup already update when the values they read change. For page titles and
metadata, see [Head management](./head-management.md).

`$effect` and `$cleanup` are available in every file without an import.

## `$effect`

```tsx
export function Inbox() {
  let unread = 3;

  $effect(() => {
    console.log('Unread messages:', unread);
  });

  function readOne() {
    unread--;
  }

  return <button onClick=readOne>"Read one ({unread} left)"</button>;
}
```

The effect runs once after the component is on the page. After that, it runs
again whenever something it reads changes. Here it reads `unread`, so each click
logs the new count. Auwla works out the dependencies from the code.

Another common use is saving to storage:

```tsx
export function Notes() {
  let text = '';

  $effect(() => {
    text = localStorage.getItem('note') ?? '';
  });

  $effect(() => {
    localStorage.setItem('note', text);
  });

  function updateText(event: InputEvent) {
    const area = event.currentTarget as HTMLTextAreaElement;
    text = area.value;
  }

  return <textarea value={text} onInput=updateText />;
}
```

The first effect reads the saved note once, when the component is on the page. The
second saves it whenever `text` changes.

## Effects run only in the browser

If your app has a server, each component also runs there to build the page's HTML.
The server has no `window`, `document`, `localStorage` or `navigator`, so code that
uses them belongs in an effect, which runs only in the browser:

```tsx
// Don't: fails on the server, and the listener stays after the component is gone
export function Shortcuts() {
  window.addEventListener('keydown', onKeyDown);
  // ...
}

// Do
export function Shortcuts() {
  $effect(() => {
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  });
  // ...
}
```

The effect gives you both halves: it doesn't run on the server, and its cleanup
removes the listener when the component goes away. Don't check `typeof window`
yourself instead: the listener would still stay behind, and if the check changes
what the component shows, the server's page and the browser's won't match.

Event handlers (`onClick=…`) only ever run in the browser, so they can use these
freely.

## Cleaning up

Return a function from the effect to undo what it did. It runs before the effect
runs again, and when the component is removed:

```tsx
export function Clock() {
  let seconds = 0;
  let speed = 1;

  $effect(() => {
    const timer = setInterval(() => {
      seconds++;
    }, 1000 / speed);

    return () => {
      clearInterval(timer);
    };
  });

  function faster() {
    speed = 2;
  }

  return (
    <section>
      <p>"{seconds} seconds"</p>
      <button onClick=faster>"Faster"</button>
    </section>
  );
}
```

When `speed` changes, the old timer is cleared and a faster one starts. When
`Clock` is removed from the page, its timer stops.

A cleanup sees the values from its own run. Here, leaving a room always leaves the
room that was joined, even after `room` has changed:

```tsx
import { join, leave } from './chat';

export function RoomChat() {
  let room = 'general';

  $effect(() => {
    const current = room;
    join(current);

    return () => {
      leave(current);
    };
  });

  function switchRoom() {
    room = 'random';
  }

  return <button onClick=switchRoom>"Go to #random"</button>;
}
```

Switching rooms calls `leave('general')`, then `join('random')`.

## `$cleanup` for setup code

Code in the component body runs once, when the component is created. If it starts
something, like a timer, use `$cleanup` to stop it when the component is removed:

```tsx
export function Countdown() {
  let left = 10;

  const timer = setInterval(() => {
    left--;
  }, 1000);

  $cleanup(() => {
    clearInterval(timer);
  });

  return <p>"{left} seconds left"</p>;
}
```

The timer doesn't need an effect: it updates `left`, and the page shows it.
`$cleanup` only makes sure it stops. You can call `$cleanup` from a helper function
too. It belongs to the component that ran the helper.

## What makes an effect run again

An effect runs again when something it **reads** changes. Changing a value isn't
reading it, so an effect that counts doesn't trigger itself:

```tsx
export function SearchBox() {
  let query = '';
  let searches = 0;

  $effect(() => {
    if (query !== '') {
      searches++;
    }
  });

  function updateQuery(event: InputEvent) {
    const input = event.currentTarget as HTMLInputElement;
    query = input.value;
  }

  return (
    <section>
      <input value={query} onInput=updateQuery />
      <p>"Searched {searches} times"</p>
    </section>
  );
}
```

This effect reads `query` and writes `searches`. Typing runs it once per change.

A few more details:

- Callbacks the effect creates don't count as its reads. In
  `socket.onMessage(() => unread++)`, the read happens later, in the callback.
- Setting a value to what it already is isn't a change. `count = 1` when `count`
  is already `1` doesn't run anything again.
- An effect can be `async`. Its cleanup is whatever the promise resolves to.
- `$effect` can go inside an `if` or a helper function. The condition counts as
  something it reads.

## Effects outside components

`$effect` also works at module scope. When the browser runs this module,
Auwla registers the effect for the app. It runs initially and whenever a
value it reads changes. Here any route can change the shared theme, and the
effect applies it to the document.

```ts
// settings.ts
export const settings = {
  theme: 'light' as 'light' | 'dark',
};

export function toggleTheme() {
  settings.theme = settings.theme === 'light' ? 'dark' : 'light';
}

$effect(() => {
  document.documentElement.dataset.theme = settings.theme;
});
```

```tsx
// ThemeButton.auwla
import { settings, toggleTheme } from './settings';

export function ThemeButton() {
  return <button onClick={toggleTheme}>"Theme: {settings.theme}"</button>;
}
```

Any component that calls `toggleTheme()` changes the same object. The module
effect runs from that change even if the button that made it is in a different
route. Components that read `settings.theme` update too. The effect belongs to
the module's runtime scope and stays active as individual pages come and go.
Keep browser APIs such as `document` and `localStorage` inside the effect so
the module can also load during server rendering.

## You don't need an effect for

- **Computed values.** Write `const total = price * quantity`, not an effect that
  sets `total`.
- **Elements.** Refs update on their own. You don't need a ref plus an effect to
  react to an element appearing. See [Refs](./refs.md).
- **Loading data.** `$fetch` and server functions already follow the values they
  use. See [Data](./data.md).
