# Films, sound and web pages

## A film

```auwla
let film: HTMLVideoElement | undefined;
let playing = false;

<video
  ref=film
  class="film"
  src="https://example.com/trailer.mp4"
  onPlay={() => { playing = true; }}
  onPause={() => { playing = false; }}
/>
<button onClick={() => { if (playing) film?.pause(); else void film?.play(); }}>
  playing ? 'Pause' : 'Play'
</button>
```

**It has no buttons of its own**, as `controls` does nothing in a native app. Make yours, which look the same everywhere. A `ref` gives you
`play()`, `pause()`, `currentTime`, `duration`, `paused` and `ended`, as on the web. Set `currentTime` to go somewhere.

- `autoplay` starts it by itself. **A browser allows that only with `muted`.**
- `loop` starts it again at its end.
- `object-fit` is how it fills its size: `contain`, the default, `cover` or `fill`.
- `onTimeUpdate` tells you it has moved on: read `event.currentTarget.currentTime`.
- `onError` runs when it can't be played.
- `src` is an address on the internet. A film from your own files does not work on a phone yet.

**The desktop has no video yet.** The space stays empty there.

## Sound

`<audio>` plays, without buttons of its own: use `play()`, `pause()`, `currentTime` and `playbackRate` through a `ref`, and `onPlay`,
`onPause`, `onEnded` and `onTimeUpdate`. On the desktop nothing is heard yet.

## A web page

```auwla
<iframe class="page" src="https://example.com/terms" title="Terms" onLoad={() => { ready = true; }} />
```

It shows a page at an address, or one you have as text: `srcdoc="<h1>Hello</h1>"`.

- Give it a size. The page in it is as wide as that, and its words are as large as in your own app.
- **Many websites refuse to be shown in an `<iframe>` in a browser.** The phone's own browser, which the app uses, shows them.
- Your app and the page in it can't talk to each other: there is no `contentWindow`.
- For a link that leaves the app, use [a link](../features/links-out.md) instead.
- It works on Android and the iPhone. On the desktop it stays empty.
