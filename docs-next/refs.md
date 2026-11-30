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

## Callback refs

Pass a function to `ref` to run code when the element is added. The function
receives the element, and `undefined` when it's removed:

```tsx
export function Gallery() {
  let imageCount = 0;

  function countImages(element: HTMLElement | undefined) {
    if (element) {
      imageCount = element.querySelectorAll('img').length;
    }
  }

  return (
    <section>
      <div ref=countImages>
        <img src="/a.jpg" alt="" />
        <img src="/b.jpg" alt="" />
      </div>
      <p>"{imageCount} images"</p>
    </section>
  );
}
```

## Passing a ref to a component

A component can take `ref` as a prop and put it on one of its elements:

```tsx
// TextField.auwla
export function TextField({ label, ref }) {
  return (
    <label>
      <span>label</span>
      <input ref={ref} />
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
