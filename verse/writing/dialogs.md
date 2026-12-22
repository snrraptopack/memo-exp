# Dialogs and sheets

A `Dialog` lies over the whole page for as long as it is there. Put it in an `if`:

```auwla
let asking = false;

<View onClick={() => { asking = true; }}><Text>"Erase everything"</Text></View>

if (asking) {
  <Dialog class="shade" aria-label="Erase everything?" onClose={() => { asking = false; }}>
    <View class="question">
      <Text>"Erase everything?"</Text>
      <View onClick=erase><Text>"Erase"</Text></View>
    </View>
  </Dialog>
}

<style>
  .shade {
    display: flex;
    align-items: center;
    justify-content: center;
    background-color: rgba(0, 0, 0, 0.5);
  }
</style>
```

**Its class is the whole layer**: how it shades the page, and where it puts what is in it. For a sheet that
comes up from below, use `flex-direction: column; justify-content: flex-end;`.

You can write it anywhere, also inside a list that scrolls. It always covers the page.

## Closing it

`onClose` runs when the person

- presses beside what is in it,
- presses the phone's back button, or Esc in a browser.

It only tells you. **You close it**, by changing the state the `if` reads. Leave `onClose` out when the person has
to answer.

## Moving in

Use a CSS animation. `@keyframes` go in a `<style global>`:

```auwla
<style>
  .sheet { animation: rise 260ms ease; }
</style>

<style global>
  @keyframes rise {
    from { transform: translateY(100%); }
    to { transform: translateY(0%); }
  }
</style>
```

## Good to know

- In an app that [fills the whole screen](./screen-edges.md#fill-the-whole-screen), so does the dialog. Keep a
  sheet clear of the phone's bar with `env(safe-area-inset-bottom)`.
- A sheet with a text field moves up with the keyboard.

[Parts](../../examples/parts/README.md) has a sheet with a field, and [Dusk](../../examples/dusk/README.md) a question.
