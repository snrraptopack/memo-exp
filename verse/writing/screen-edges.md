# Screen edges

A phone draws its own things over the edges of the screen: the clock and battery at the top, and the
back and home buttons, or a thin line, at the bottom.

```text
┌──────────────────┐
│ 12:30      ▂▄▆ █ │  ← status bar
├──────────────────┤
│                  │
│    your page     │
│                  │
├──────────────────┤
│    ◁   ○   □     │  ← navigation bar
└──────────────────┘
```

## Do nothing

By default your page sits between the bars, and nothing covers it. The bars take the `background`
color from [`native.config.ts`](../reference/settings.md), so give it your page's color and they blend in:

```ts
background: '#f6f6f3',
```

For most apps this is all you need.

## Fill the whole screen

Some apps look better when a colored header or a photo goes right to the top, behind the clock. Turn
that on:

```ts
edgeToEdge: true,
```

Your page now starts at the very top of the screen. The color goes behind the clock, as you wanted,
but so does your title:

```text
without spacing           with spacing
┌──────────────────┐      ┌──────────────────┐
│ My Title  ▂▄▆ █  │      │ 12:30     ▂▄▆ █  │  header color
│██████████████████│      │ My Title         │  behind both
│                  │      │                  │
└──────────────────┘      └──────────────────┘
```

So push the title down by the height of the status bar. That height is different on every phone, so
you can't write a number. You ask for it, with `env(safe-area-inset-top)`:

```css
.header {
  background-color: #18181b;
  padding-top: env(safe-area-inset-top);
}
```

Read it as "the space the phone needs at the top". On a phone with a 24 pixel status bar it is
`24px`. There is one for each edge:

| Write | It is |
| --- | --- |
| `env(safe-area-inset-top)` | the status bar, or the camera cutout |
| `env(safe-area-inset-bottom)` | the navigation bar |
| `env(safe-area-inset-left)`, `env(safe-area-inset-right)` | what is at the sides, when the phone is turned |

At the top, add your own spacing with `calc`:

```css
.header {
  padding-top: calc(env(safe-area-inset-top) + 12px);
}
```

At the bottom, take the larger of the two with `max`. An iPhone keeps 34 pixels free there for one thin line, which is room enough
by itself. With your own spacing on top of it, there is a big empty gap under your buttons:

```css
/* Not like this */
.bottom-buttons {
  padding-bottom: calc(env(safe-area-inset-bottom) + 12px);
}

/* Like this */
.bottom-buttons {
  padding-bottom: max(12px, env(safe-area-inset-bottom));
}
```

If you turn on `edgeToEdge` and write `env(safe-area-inset-top)` nowhere, Auwla keeps the page below the clock anyway, and
`auwla android` tells you. Once it is anywhere in your styles, the whole screen is yours. So check each page: one that you forget goes
under the clock.

The sizes update when the phone is turned. Where nothing covers the page, as in a desktop window,
they are `0`, so the same CSS is right everywhere.

This is standard CSS, not an Auwla invention: browsers have it for phones with a notch. To use it on
the web version too, add `viewport-fit=cover` to the page's `<meta name="viewport">`.

## The color of the clock and battery

They are light on a dark page and dark on a light one. By default they follow the phone's own setting. An app with a dark look of its
own is followed too, when its styles say so with `color-scheme`:

```css
:root[data-theme='dark'] {
  color-scheme: dark;
}
```

They go by the `background` in [`native.config.ts`](../reference/settings.md) for that look. For another color, name it in the page's head:
`<meta name="theme-color" content="#18181b" />`.

**With `edgeToEdge` the clock and battery stay readable by themselves.** The app looks at what your page shows under them: they turn light on
a dark page and dark on a light one, also when one page of the app is dark and the next is light.

## The keyboard

When the keyboard opens, the page gets shorter to make room, so a field at the bottom stays in
view. You don't need to do anything, with or without `edgeToEdge`.
