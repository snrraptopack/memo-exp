# `document`

| Name | What it is for |
| --- | --- |
| `querySelector()`, `querySelectorAll()`, `getElementById()` | [finding elements](#find-an-element) |
| `getElementsByClassName()`, `getElementsByTagName()` | the same |
| `createElement()`, `createElementNS()`, `createTextNode()` | [making them](#make-an-element) |
| `body` | where to put what stands over the page |
| `documentElement` | [`<html>`](#a-theme-on-html), for a theme |
| `head` | what a package puts there is kept, and [does nothing](#head) |
| `title` | [the title](#the-title) |
| `cookie` | [cookies](#cookies) |
| `visibilityState`, `hidden`, `hasFocus()` | whether the app is in front |
| `activeElement` | the field the person types in, or `null` |
| `addEventListener()` | [events](#events) |

## Find an element

A [`ref`](./elements.md#get-one) is the simplest way to reach an element of your own component. For one elsewhere, ask `document`:

```ts
document.getElementById('comments')?.scrollIntoView({ behavior: 'smooth' });
const open = document.querySelectorAll('.card.open');
```

- A selector may have tags, classes, ids, attributes (`[href^="/s/"]`), what an element is in (`ul > li`, `.card a`), and
  `:checked`, `:disabled` and `:focus`.
- You get a plain array, so `map` and `filter` work on it. It does not follow what changes later.

## Make an element

Your components make the page. By hand, you mostly need one to hand to a package, or a link to press:

```ts
const link = document.createElement('a');
link.href = URL.createObjectURL(file);
link.download = 'notes.txt';
document.body.append(link);
link.click();
link.remove();
```

`innerHTML` takes one `<svg>` and no other HTML. Show a page of HTML in an [`<iframe>`](../writing/video-and-web-pages.md#a-web-page).

## The title

`document.title` is what your [`<head>`](../../docs-next/head-management.md) says, and you can set it:

```ts
document.title = unread > 0 ? `(${unread}) Banter` : 'Banter';
```

On the desktop it is the window's title. A phone shows it nowhere. The next `<head>` that has a `<title>` takes its place.

## Events

A press reaches `document` after the elements it went through, so this closes a menu when the person presses elsewhere:

```auwla
export function Menu() {
  let open = false;
  let box: HTMLDivElement | undefined;

  $effect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (!box?.contains(event.target as Node)) {
        open = false;
      }
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  });

  return (
    <div class="menu" ref=box>
      <button onClick={() => { open = !open; }}>"More"</button>
      if (open) {
        <ul><li>"Rename"</li><li>"Delete"</li></ul>
      }
    </div>
  );
}
```

To hear of an event before the elements do, listen with `{ capture: true }`. So you also hear of those that do not bubble: `focus`, and the
`scroll` of any box.

`visibilitychange` comes as the person leaves the app and comes back: [Leaving and coming back](../features/app-lifecycle.md).

## A theme on `<html>`

```ts
document.documentElement.dataset.theme = 'dark';
document.documentElement.classList.toggle('large-text', large);
document.documentElement.style.setProperty('--accent', color);
```

Styles for `:root[data-theme='dark']` and `:root.large-text` follow at once. [A whole example](../writing/html.md#a-theme-on-html) keeps
what the person chose.

## Cookies

```ts
document.cookie = `timezone=${encodeURIComponent(zone)}; path=/; max-age=31536000`;
```

It goes to your server with the next request. What it can read, and what it can't, is in [Signing in](../features/sign-in.md).

## Head

Some packages add their styles as the app runs, with `document.head.append(style)`. Nothing fails, and **those styles do not apply**: a
native app takes its styles from the build. Import the package's CSS file instead, where it has one.
