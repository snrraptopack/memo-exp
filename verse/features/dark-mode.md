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

The desktop window stays in the light look for now.
