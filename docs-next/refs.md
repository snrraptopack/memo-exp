# Refs

A ref gives you the actual DOM element, for things like focusing an input,
measuring a box or handing a canvas to a chart library.

## Getting an element

Declare a variable, and pass it to the element's `ref` attribute:

```tsx
export function Comment() {
  let input!: HTMLInputElement;

  function startReply() {
    input.focus();
  }

  return (
    <section>
      <button onClick=startReply>"Reply"</button>
      <input ref=input placeholder="Write a reply" />
    </section>
  );
}
```

Auwla sets `input` to the `<input>` element once it's on the page. When the
element is removed, the variable goes back to `undefined`.

The `!` in `let input!: HTMLInputElement` tells TypeScript the value is set later.
If the element can be missing, type it as `HTMLInputElement | undefined` instead.

## Refs are reactive

A ref is a variable like any other, and Auwla writes to it. So anything that reads
the ref updates when the element appears, is replaced or goes away:

```tsx
export function Details() {
  let open = false;
  let panel: HTMLElement | undefined;

  function toggle() {
    open = !open;
  }

  return (
    <section>
      <button onClick=toggle>"Toggle"</button>
      <p>panel === undefined ? "Panel is closed" : "Panel is open"</p>
      if (open) {
        <div ref=panel>"Details go here"</div>
      }
    </section>
  );
}
```

Refs update when the element changes, not when it resizes. To follow its size, use
a `ResizeObserver` in an effect.

## Refs and effects

An effect runs after its component's refs are set, so the element is ready. If the
effect reads the ref, it runs again when the element is replaced:

```tsx
import { drawLine } from './chart';

export function Sparkline() {
  const points = [3, 5, 2];
  let canvas: HTMLCanvasElement | undefined;

  $effect(() => {
    if (canvas) {
      drawLine(canvas, points);
    }
  });

  function addPoint() {
    points.push(8);
  }

  return (
    <section>
      <canvas ref=canvas width="200" height="40" />
      <button onClick=addPoint>"Add point"</button>
    </section>
  );
}
```

The effect draws when the canvas is first on the page, and again each time a point
is added.

Changing an element through its ref, like `canvas.width = 400` or
`box.classList.add('open')`, is DOM work. It doesn't count as changing the ref, so
it doesn't re-run effects that read the ref.

## Several elements

Put refs in an object when you have several:

```tsx
export function LoginForm() {
  const fields: Record<string, HTMLInputElement> = {};
  let error = '';

  function submit(event: SubmitEvent) {
    event.preventDefault();

    if (fields.email.value === '') {
      error = 'Enter your email.';
      fields.email.focus();
      return;
    }

    if (fields.password.value === '') {
      error = 'Enter your password.';
      fields.password.focus();
      return;
    }

    error = '';
  }

  return (
    <form onSubmit=submit>
      <input ref={fields.email} type="email" />
      <input ref={fields.password} type="password" />
      <p>error</p>
      <button type="submit">"Log in"</button>
    </form>
  );
}
```

`ref={fields.email}` uses braces because it's a property, not a single name.

## Give one element several refs

Pass a ref array to give the same element to several targets. This works in
both `.auwla` and `.tsx`. An entry can be a writable variable, a writable object
property, or a callback. Each callback can return its own cleanup.

```tsx
export function SearchField() {
  let input: HTMLInputElement | undefined;
  const fields: { search?: HTMLInputElement } = {};

  function observe(node: HTMLInputElement) {
    const observer = new ResizeObserver(() => console.log(node.clientWidth));
    observer.observe(node);

    return () => {
      observer.disconnect();
    };
  }

  return (
    <section>
      <input aria-label="Search" ref={[input, fields.search, observe]} />
      <button type="button" onClick={() => input?.focus()}>"Focus search"</button>
    </section>
  );
}
```

Here `input` and `fields.search` both point to the search field. When the field
leaves, Auwla clears those assignments and calls the observer cleanup.

## Callback refs

Pass a function to `ref` to set something up when the element is connected.
The callback receives the element. Return a cleanup function to undo the setup
when that element goes away or the ref is replaced.

```auwla
export function MeasuredPanel() {
  let open = true;
  let width = 0;

  function observePanel(element: HTMLDivElement) {
    const observer = new ResizeObserver(() => {
      width = Math.round(element.getBoundingClientRect().width);
    });

    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }

  function toggle() {
    open = !open;
  }

  return (
    <section>
      <button onClick=toggle>"Toggle panel"</button>
      if (open) {
        <div ref=observePanel>"Panel width: {width}px"</div>
      }
    </section>
  );
}
```

Closing the panel calls `observer.disconnect()` through the returned cleanup.
Reopening creates a new element and a new observer. Use a variable ref when
other code needs to read the element. Use a callback ref when the setup and
cleanup belong to that element itself.

## What a library may change

Auwla owns the elements it renders. To add, remove or reorder rows, change
the data; Auwla moves the elements. Through a ref you may read and measure an
element, focus it, scroll to it and listen to its events. If you change an
attribute, a class or some text that Auwla also sets, Auwla puts its own value
back the next time it updates it.

Don't remove, replace or move single elements Auwla made. Auwla doesn't
expect it, and the page can end up wrong.

To hand part of the page to a library, give it an element with nothing inside
it in your markup:

```auwla
import { createChart } from 'some-chart-library';

export function SalesChart({ points }) {
  function mountChart(element: HTMLDivElement) {
    const chart = createChart(element, points);
    return () => chart.destroy();
  }

  return <div class="chart" ref=mountChart />;
}
```

Auwla never touches what the library puts inside that element. The content
moves with the element when keyed rows are reordered, and it goes away with
the element, so clean up in the ref's cleanup. A page rendered on the server
sends the element empty, and the library fills it in the browser.

If a whole list's container is moved somewhere else while Auwla is removing
it, Auwla still removes its own rows and leaves anything else in the
container alone. Moving parts of the page that are still showing from one
parent to another isn't supported.

## Passing a ref to a component

A component can take `ref` as a prop and put it on one of its elements:

```auwla
// TextField.auwla
export function TextField({ label, ref }) {
  return (
    <label>
      <span>label</span>
      <input ref=ref />
    </label>
  );
}
```

```tsx
// Signup.auwla
import { TextField } from './TextField.auwla';

export function Signup() {
  let nameInput!: HTMLInputElement;

  function fillExample() {
    nameInput.value = 'Ama Mensah';
  }

  return (
    <section>
      <TextField label="Name" ref=nameInput />
      <button onClick=fillExample>"Use example"</button>
    </section>
  );
}
```

`nameInput` is the `<input>` inside `TextField`.
