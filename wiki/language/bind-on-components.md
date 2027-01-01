# Idea: `bind` on your own components

**On hold** (2026-12-28). Not accepted and not built. Today `bind` on a component is an error, JPX1021. This page is for deciding later
whether it is wanted.

## When you would want it

`bind` works on what HTML has: `<input>`, `<textarea>`, `<select>`. The question comes when you draw a control yourself, such as a
switch, a row of stars or a stepper with a minus and a plus, and want to use it like an `<input>`.

A plain prop goes one way: from the page into the component. That is enough to **show** the switch. It is not enough for a press on the
switch to change the page's value. For that the component has to tell the page, so you write two things each time:

```auwla
// Today: the value goes in, and a function brings the new one back.
<Switch on={bike.lights} change={(on) => { bike.lights = on; }} />
<Switch on={bike.sounds} change={(on) => { bike.sounds = on; }} />
<Stars count={ride.stars} change={(count) => { ride.stars = count; }} />
```

`bind` on a component would be the short way to write that same pair:

```auwla
// The idea.
<Switch bind={bike.lights} />
<Switch bind={bike.sounds} />
<Stars bind={ride.stars} />
```

It is the same step as from `<input value={name} onInput={…} />` to `<input bind=name />`, for a control that is yours.

## What to do without it

- **The value and a function**, as above. It always works.
- **A real control inside.** [Ride's switch](../../examples/_ride/src/parts/Switch.auwla) has a `<slot />`, and the page puts a checkbox in it.
  The checkbox has the `bind`, and the switch is drawn by `:has(input:checked)`:

  ```auwla
  <Switch title="Lights" text="The lamp in front, and the light behind.">
    <input type="checkbox" bind={bike.lights} />
  </Switch>
  ```

  This also gives a screen reader and a form a real checkbox. It does not help for stars or a stepper, which no HTML control is like.

## What there is to decide

1. **What the component receives.** The smallest answer is two ordinary props with fixed names, `value` and `change`. Then `bind` stays a
   shorter way of writing, and any component with those two props can be bound.
2. **What it is called for more than one value.** `bind:from={trip.from} bind:to={trip.to}` for a date range. The spec keeps `bind:name` free for
   this ([bind.md](spec/bind.md), edge-case rule 6).
3. **Whether the types say enough.** `<Switch bind={bike.name} />`, words for a switch, has to be an error at that place, as it is for a checkbox.

## When to come back to it

When an app has two or three controls of its own that no HTML control can stand in for, and the `value` and `change` pair is written again and
again. Until then the two ways above are enough.
