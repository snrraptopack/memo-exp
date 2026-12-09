# Conditionals and lists

[Writing `.auwla` files](./auwla-files.md#conditions) shows the `if` and `for`
syntax. This page covers how they behave when your data changes.

## Showing and hiding

When an `if` switches branches, the old branch is removed from the page and the
new one is built. A component inside a branch starts fresh each time the branch
opens:

```tsx
function Feedback() {
  let votes = 0;

  function vote() {
    votes++;
  }

  return <button onClick=vote>"Helpful ({votes})"</button>;
}

export function Help() {
  let open = true;

  function toggle() {
    open = !open;
  }

  return (
    <section>
      <button onClick=toggle>open ? "Hide" : "Show"</button>
      if (open) {
        <Feedback />
      }
    </section>
  );
}
```

Vote twice, hide the section, and show it again: the button says "Helpful (0)".
If you want the count to survive, keep `votes` in `Help` and pass it down as a
prop.

While a branch stays open, nothing in it is rebuilt. Only the parts that changed
are updated.

## Animating an element as it leaves

An element can animate as it appears with plain CSS: `@starting-style` or a
keyframe animation runs when it's added. When a branch closes or a row is removed,
though, the element goes at once, before an animation could run. Give it `leave`
to let it finish first.

With a class, the element gets that class as it leaves, and stays until the
animations and transitions the class starts have ended:

```tsx
if (saved) {
  <p class="notice" leave="closing">"Saved"</p>
}
```

```css
.closing {
  animation: fade-out 200ms ease forwards;
}

@keyframes fade-out {
  to { opacity: 0; transform: translateY(4px); }
}
```

With a function, the element stays until the promise the function returns
settles. Use it with the browser's `animate()` or with an animation library:

```tsx
function fadeOut(element: Element) {
  return element.animate({ opacity: [1, 0] }, 200).finished;
}

export function Notes({ notes }: { notes: Note[] }) {
  return (
    <ul>
      for (const note of notes) {
        <li key={note.id} leave=fadeOut>note.text</li>
      }
    </ul>
  );
}
```

While the element leaves:

- It can't be clicked or focused: it is `inert`.
- The rest of the page carries on. The other branch appears beside it, the rows
  around it are updated, and the effects and cleanups of what was inside it have
  already run.
- An animation that was already running inside it, like a loading spinner, isn't
  waited for, and neither is one that never ends.
- After 5 seconds it goes anyway, so a broken animation can't keep it on the page.

Put `leave` on the element that is removed: the root of a branch or of a row. An
element inside it leaves together with it. If the class starts no animation, for
example because your CSS turns animations off for people who ask for reduced
motion, the element is removed at once.

For animating route changes, tabs, or whole grids—and choosing between `leave`
and `<Transition>`—see [Transitions and animations](./view-transitions.md).

## Returning early

A component can return different markup depending on its props or state, the
usual JavaScript way:

```tsx
type User = { name: string };

export function Account({ user }: { user: User | null }) {
  if (user === null) {
    return <p>"Please sign in."</p>;
  }

  return (
    <section>
      <h2>"Welcome, {user.name}"</h2>
    </section>
  );
}
```

When `user` changes from `null` to a user, the page switches to the second
version. A `switch` with a `return` in each case works the same way.

## Lists

Give each row a `key` that identifies its item, usually an id from your data:

```tsx
<ul>
  for (const product of shown) {
    <li key={product.id}>"{product.name} — GH₵ {product.price}"</li>
  }
</ul>
```

When the list changes, Auwla uses the keys to work out which rows were added,
removed or moved. It updates only those rows and moves existing elements instead
of rebuilding them.

### Keys keep each row's state

A row keeps its state when the list is reordered, because the key goes with it:

```auwla
type Song = { id: number; title: string };

function SongRow({ song }: { song: Song }) {
  let liked = false;

  function like() {
    liked = true;
  }

  return (
    <li>
      song.title
      if (liked) {
        " ♥"
      }
      <button onClick=like>"Like"</button>
    </li>
  );
}

export function Playlist() {
  let songs: Song[] = [
    { id: 1, title: 'Ye Ye' },
    { id: 2, title: 'Kwaku the Traveller' },
    { id: 3, title: 'Monica' },
  ];

  function shuffle() {
    songs = [songs[2], songs[0], songs[1]];
  }

  return (
    <section>
      <ul>
        for (const song of songs) {
          <SongRow key={song.id} song=song />
        }
      </ul>
      <button onClick=shuffle>"Shuffle"</button>
    </section>
  );
}
```

Like the first song, then shuffle. The heart moves with "Ye Ye" to its new
position.

Without keys, rows are matched by position. After a shuffle, the heart would
stay on the first row, whatever song is now in it. Use keys whenever rows can
move, be inserted or be removed.

### Filtering and sorting

Compute the rows you want to show from your data, and loop over that:

```tsx
export function Products() {
  const products = [
    { id: 1, name: 'Kente scarf', price: 120, inStock: true },
    { id: 2, name: 'Shea butter', price: 35, inStock: false },
    { id: 3, name: 'Clay pot', price: 60, inStock: true },
  ];

  let onlyInStock = false;
  let sortBy: 'name' | 'price' = 'name';

  const shown = products
    .filter(product => !onlyInStock || product.inStock)
    .sort((a, b) => {
      if (sortBy === 'price') {
        return a.price - b.price;
      }
      return a.name.localeCompare(b.name);
    });

  function toggleStock() {
    onlyInStock = !onlyInStock;
  }

  function sortByPrice() {
    sortBy = 'price';
  }

  return (
    <section>
      <button onClick=toggleStock>"In stock only"</button>
      <button onClick=sortByPrice>"Sort by price"</button>

      if (shown.length === 0) {
        <p>"Nothing matches."</p>
      } else {
        <ul>
          for (const product of shown) {
            <li key={product.id}>"{product.name} — GH₵ {product.price}"</li>
          }
        </ul>
      }
    </section>
  );
}
```

`shown` is recomputed when `products`, `onlyInStock` or `sortBy` changes, and the
list updates to match.

### Editing one item

Changing a field of one item, like `product.price = 50`, updates only that row.
The rest of the list isn't touched.

## Starting a component over with a key

A `key` also works outside lists. When the key changes, the component is
removed and a new one is built in its place. Use it to reset a component when
what it shows changes:

```auwla
function Composer({ contact }: { contact: string }) {
  let draft = '';

  function updateDraft(event: InputEvent) {
    const input = event.currentTarget as HTMLInputElement;
    draft = input.value;
  }

  return (
    <div>
      <input value=draft onInput=updateDraft />
      <p>"To {contact}: {draft}"</p>
    </div>
  );
}

export function Messages() {
  let contact = 'Ama';

  function switchToKofi() {
    contact = 'Kofi';
  }

  return (
    <section>
      <button onClick=switchToKofi>"Message Kofi"</button>
      <Composer key=contact contact=contact />
    </section>
  );
}
```

Type a message to Ama, then switch to Kofi: the draft is empty again.

## Large lists

Lists are one of the fastest parts of Auwla. Adding, removing, sorting and
updating rows only touches the rows that changed, so lists with thousands of rows
stay quick.
