# Effects

Use `$effect` **inside a component or at module scope, outside any component**.
A component effect follows that component's lifetime. A
[module-level effect](#effects-outside-components) can follow shared state
changed from anywhere in the app and keep running across navigation.

Use an effect when a browser API or external system needs to follow your state,
such as `localStorage`, a WebSocket, or a chart library.

Computed values and markup already update when the values they read change, and a
timer or a click needs no effect either. If you come from another framework, read
[You might not need an effect](./you-might-not-need-an-effect.md) first.

`$effect` and `$cleanup` are available in every file without an import.

## `$effect`

```tsx
export function Inbox() {
  let unread = 3;

  $effect(() => {
    console.log('Unread messages:', unread);
  });

  return <button @click={unread--}>"Read one ({unread} left)"</button>;
}
```

The effect runs once after the component is on the page. After that, it runs
again whenever something it reads changes. Here it reads `unread`, so each click
logs the new count. Auwla works out the dependencies from the code.

Another common use is saving to storage:

```auwla
export function Notes() {
  let text = '';

  $effect(() => {
    text = localStorage.getItem('note') ?? '';
  });

  $effect(() => {
    localStorage.setItem('note', text);
  });

  return <textarea bind=text />;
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

Event handlers (`@click=…`, `onClick=…`) only ever run in the browser, so they can use these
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

  return (
    <section>
      <p>"{seconds} seconds"</p>
      <button @click={speed = 2}>"Faster"</button>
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

  return <button @click={room = 'random'}>"Go to #random"</button>;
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
reading it, so an effect that also counts doesn't trigger itself:

```auwla
export function SearchBox() {
  let query = '';
  let saves = 0;

  $effect(() => {
    localStorage.setItem('query', query);
    saves++;
  });

  return (
    <section>
      <input bind=query />
      <p>"Saved {saves} times"</p>
    </section>
  );
}
```

This effect reads `query` and writes `saves`. It runs once as the component appears,
and once for each change as you type.

A few more details:

- What the effect makes for itself doesn't run it again. See
  [Working with a library](#working-with-a-library).
- Callbacks the effect creates don't count as its reads. In
  `socket.onMessage(() => unread++)`, the read happens later, in the callback.
- Setting a value to what it already is isn't a change. `count = 1` when `count`
  is already `1` doesn't run anything again.
- An effect can be `async`. Its cleanup is whatever the promise resolves to.
- `$effect` can go inside an `if` or a helper function. The condition counts as
  something it reads.

### An effect that starts itself again

A callback that comes later can change something the effect reads. The effect then
runs again, starts the same work again, and gets the same callback again. This one
tells the server what has been read. While the server can't be reached, it asks
again at once, many times a second, for as long as the page is open:

```ts
// Not like this: the failure changes `told`, and the effect reads `told`
$effect(() => {
  if (told !== newest) {
    told = newest;
    markRead(newest).catch(() => {
      told = '';
    });
  }
});

// Like this: a failure waits before it changes `told`
$effect(() => {
  if (told !== newest) {
    told = newest;
    markRead(newest).catch(() => {
      setTimeout(() => {
        told = '';
      }, 10_000);
    });
  }
});
```

If it doesn't matter that one is missed, leave the `catch` empty: the next message
calls `markRead` again.

## Working with a library

A map, a chart or an editor is an object that you make once the page has a place
for it. Make it in an effect, and remove it in the cleanup:

```auwla
import { Map as MapView } from 'maplibre-gl';

export function Places() {
  let holder: HTMLDivElement | undefined;
  let view: MapView | null = null;
  let zoom = '';

  $effect(() => {
    const map = new MapView({ container: holder!, style: '/style.json' });
    map.on('zoomend', () => {
      zoom = map.getZoom().toFixed(1);
    });
    view = map;

    return () => {
      map.remove();
    };
  });

  return (
    <section>
      <div class="map" ref=holder />
      <p>"Zoom {zoom}"</p>
      <button @click={view?.zoomIn()}>"Closer"</button>
    </section>
  );
}
```

The effect runs once. Moving the map calls the callback, which updates the page,
and the map stays the same one. The object needs no wrapper, and no file of its
own.

Inside the effect, use the `const`. The component's variable is something the
effect can read, so reading it there makes the effect follow it:

```ts
// Not like this: the effect reads `view`, so it runs again when the map changes
$effect(() => {
  view = new MapView({ container: holder!, style: '/style.json' });
  view.on('zoomend', showZoom);
});

// Like this
$effect(() => {
  const map = new MapView({ container: holder!, style: '/style.json' });
  map.on('zoomend', showZoom);
  view = map;
});
```

Some objects need no place on the page, such as the things in a 3D scene. Make
those right in the component, as you would in a plain script. This one uses
[three.js](https://threejs.org):

```auwla
import { BoxGeometry, Mesh, MeshStandardMaterial, Scene } from 'three';

export function Box() {
  let color = 'tomato';
  const paint = new MeshStandardMaterial({ color });
  const box = new Mesh(new BoxGeometry(), paint);
  const scene = new Scene();
  scene.add(box);

  return (
    <section>
      <button @click={box.rotation.y += 0.5}>"Turned {box.rotation.y.toFixed(1)}"</button>
      <button @click={color = 'royalblue'}>"Paint it blue"</button>
    </section>
  );
}
```

- **The first button** changes the box itself. The box stays the same one, and
  the page shows its new angle.
- **The second button** changes `color`, which is your own value. The paint was
  made from it, so Auwla makes the paint again, then the box that holds the
  paint, then the scene that holds the box. The new box starts at an angle of 0.
  To keep the angle, change the paint you have: `paint.color.set('royalblue')`.

Changing thousands of such objects for each frame costs nothing extra while the
page shows none of them. Auwla looks for changes only in what the page shows.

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

```auwla
// ThemeButton.auwla
import { settings, toggleTheme } from './settings';

export function ThemeButton() {
  return <button @click=toggleTheme>"Theme: {settings.theme}"</button>;
}
```

Any component that calls `toggleTheme()` changes the same object. The module
effect runs from that change even if the button that made it is in a different
route. Components that read `settings.theme` update too. The effect belongs to
the module's runtime scope and stays active as individual pages come and go.
Keep browser APIs such as `document` and `localStorage` inside the effect so
the module can also load during server rendering.
