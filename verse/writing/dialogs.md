# Dialogs and sheets

A `<dialog>` opens over everything, in the middle, with its `::backdrop` behind it:

```auwla
let dialog: HTMLDialogElement | undefined;

<button onClick={() => dialog?.showModal()}>"New group"</button>
<dialog ref=dialog onClose={() => { creating = false; }}>
  <form method="dialog">
    <p>"Leave without saving?"</p>
    <button value="leave">"Leave"</button>
  </form>
</dialog>
```

You can write it anywhere, also inside a list that scrolls. It always covers the page.

## Closing it

- A button in a `<form method="dialog">` closes it. `returnValue` is then the button's `value`.
- `close()` does it from code.
- The phone's back button closes it, after `onCancel`, as Escape does in a browser.
- With `closedby="any"`, a press beside it does too.

`onClose` runs however it was closed. `show()` does the same as `showModal()` in a native app.

## A sheet from below

Move it to the foot of the screen with its margins, and let it rise with an animation. `@keyframes` go in a `<style global>`:

```auwla
<dialog ref=sheet class="sheet" aria-label="Write a note" closedby="any">…</dialog>

<style>
  .sheet {
    width: 100%;
    max-width: none;
    margin: auto 0 0;
    padding: 24px 20px calc(env(safe-area-inset-bottom) + 24px);
    border: 0;
    border-radius: 28px 28px 0 0;
    animation: rise 260ms ease;
  }

  .sheet::backdrop { background-color: rgba(0, 0, 0, 0.45); }
</style>

<style global>
  @keyframes rise {
    from { transform: translateY(100%); }
    to { transform: translateY(0%); }
  }
</style>
```

- In an app that [fills the whole screen](./screen-edges.md#fill-the-whole-screen), so does the dialog. The `env(safe-area-inset-bottom)`
  above keeps the sheet clear of the phone's bar.
- A sheet with a text field moves up with the keyboard.

[Parts](../../examples/parts/README.md) has a sheet with a field, and [Dusk](../../examples/dusk/README.md) a question.

## A question with `confirm()`

`confirm()` and `alert()` show a question over the page. The code after one runs once the person has answered, as in a
browser:

```ts
function remove() {
  if (!confirm('Delete this message?')) return;
  deleteMessage(id);
}
```

To wait, the build makes the function `async`, and each function of the same module that calls it. So a helper may give the answer:

```ts
const sure = () => confirm('Delete this message?');

function remove() {
  if (sure()) deleteMessage(id);
}
```

A function that gives something and is called from elsewhere, as an exported one is, has to be `async` already. The build says so.
