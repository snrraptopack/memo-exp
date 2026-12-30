# Dark mode

Write the dark look in your styles, as on the web:

```css
.card {
  color: #18181b;
  background-color: #ffffff;
}

@media (prefers-color-scheme: dark) {
  .card {
    color: #fafafa;
    background-color: #27272a;
  }
}
```

It changes at once when the person changes their phone's setting. Then give the app both backgrounds in
`native.config.ts`, or it opens with a white flash in the dark:

```ts
background: { light: '#ffffff', dark: '#18181b' },
```

In code, `matchMedia('(prefers-color-scheme: dark)').matches` gives the same answer.

The desktop window does not follow the PC's setting: `@media (prefers-color-scheme: dark)` never applies
there. A look of your own, as below, works everywhere.

## Let the person choose

`@media` follows the phone. For a choice inside the app, keep the colors in variables and change them with a
class on your outermost element:

```auwla
<main class="app {dark ? 'dark' : ''}">
```

```css
.app { --card: #ffffff; --ink: #1c2044; }
.app.dark { --card: #171a36; --ink: #eef0ff; }

.card { background-color: var(--card); }
```

Every component inside can use them.

## The phone's bars

Say what color is behind them with the web's own tag, and the clock and buttons turn dark or light to show on
it:

```auwla
<head>
  <meta name="theme-color" content={dark ? '#0c0e22' : '#e9eefc'} />
</head>
```

- Write the color as `#rrggbb`.
- The app remembers it, and opens with it the next time.
- Without this tag, the bars follow `background` in `native.config.ts`.

[Dusk](../../examples/dusk/README.md) does both.
