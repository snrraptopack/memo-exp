# Pictures and icons

## Pictures

Import one, or put it in `public/` and name it from there. Both work in markup and in CSS:

```tsx
import logo from './logo.png';

<img src={logo} alt="Stall" />
<img src="/paper.png" alt="" />
<img src={`/flags/${code}.svg`} alt={country} />
```

- **Give it a size**, in its class or by `width` and `height`. A native picture has none until it has loaded.
- `object-fit` and `object-position` say how it fills that size, as on the web.
- `alt` says what it shows, or is `""` for a decoration.
- **In an app without a server**, the pictures of `public/` that your code names are in the app. Of a folder that you add the rest of the address
  to, as with the flags above, all are.
- **In an app with a server**, a phone and a desktop get them from the server, as a browser does. Import a picture to have it in the app.

## Pictures and sounds behind a sign-in

`<img src="/media/12">` is on your app's server, as in a browser, and gets the person's sign-in cookie. This is so for `<audio>` and
`<video>` as well.

## Icons and drawings

Write `<svg>` as on the web. Most icon sets give you one to copy, such as [Lucide](https://lucide.dev):

```auwla
<svg class="icon" viewBox="0 0 24 24">
  <path d="M5 12h14" />
  <path class="down" d="M12 5v14" />
</svg>

<style>
  .icon { width: 24px; fill: none; stroke: currentColor; stroke-width: 2; }
  .down { stroke: var(--accent); }
</style>
```

It stays sharp at any size. `fill`, `stroke` and the like work in rules, in `style={…}` and as attributes, for the
`<svg>` and for each shape. `currentColor` is the `color` of the `<svg>`, so an icon can follow your light and
dark looks. Shapes can come from components, conditions and lists, and their values can change.

In a native app Lynx draws the whole `<svg>` as one picture, so:

- A shape moves by a `transition`, an `animation` or `animate()`, as on the web. The page draws the whole `<svg>` again for each
  frame, so keep one that never stops small, such as a spinner. A `transform` or an `opacity` on the `<svg>` itself costs less.
- Put `onClick` on the `<svg>`, or on the `<button>` around it. A shape takes no events.
- Give it a `width`, in its class or as an attribute. The height follows from the `viewBox`. With neither, it is as wide as
  what it stands in.

An SVG file works in an `<img>` too, with the `<style>`, the words and the pictures in it. It is a picture then, so your page's
colors and fonts do not reach into it.
