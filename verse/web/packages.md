# Packages from npm

Install one and import it. It goes into the native app like your own code, and finds the same `window` and `document`.

These were tried, unchanged, on the desktop and on Android:

| For | Packages |
| --- | --- |
| working something out | `date-fns`, `dayjs`, `zod`, `clsx`, `nanoid`, `marked` |
| moving things | `gsap`, `animejs`, `canvas-confetti` |
| a carousel to swipe | `embla-carousel` |
| placing a menu or a tooltip | `@floating-ui/dom` |

Before you add a package for motion, see whether [CSS or `animate()`](../writing/motion.md) does it. They add
nothing to the size of the app, and go on smoothly while your code is busy.

## Will another one work?

| It needs | Then |
| --- | --- |
| nothing of the page | it works |
| to find, change, measure or move elements | it works, where the [members](./elements.md) and [styles](./window.md#how-an-element-looks) it asks for are there |
| `document.head` for its styles | it runs without them; [import its CSS file](./document.md#head) |
| WebGL, such as three.js | [on Android](../../docs-next/native/ui-and-styling.md#webgl-and-threejs), not on the desktop |
| `innerHTML`, a `<table>`, to talk to the page in an `<iframe>`, or a `Worker` | it does not |
| React, Vue or another framework | not in an Auwla app |
| Node, such as `fs` | only [on your server](../../docs-next/server.md) |

Try it with `auwla desktop` first, which starts the quickest. Something that is missing says so by name, such as `Worker is not defined`.

## Tips

- **Import it in the component that uses it**, or in a module of that component. The native app starts at your root component, so what
  only `main.ts` imports is not in it.
- **Start it in an `$effect` or a `ref`**, and stop it as the component leaves:

  ```auwla
  import EmblaCarousel from 'embla-carousel';

  export function Slides({ names }: { names: string[] }) {
    let box: HTMLDivElement | undefined;

    $effect(() => {
      const carousel = EmblaCarousel(box!);
      return () => carousel.destroy();
    });

    return (
      <div class="slides" ref=box>
        <div class="track">
          for (const name of names) {
            <div key=name class="slide">name</div>
          }
        </div>
      </div>
    );
  }

  <style>
    .slides { overflow: hidden; touch-action: pan-y; }
    .track { display: flex; }
    .slide { flex: 0 0 100%; height: 200px; }
  </style>
  ```

- **Two things in a pattern are not known**: the flag `d`, and `\p{…}` or `\-` in one made from a text, `new RegExp('\\p{L}', 'u')`.
  Written as `/\p{L}/u`, it works.
