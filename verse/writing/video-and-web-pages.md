# Films and web pages

## A film

```auwla
let film: HTMLVideoElement | undefined;
let playing = false;

<Video
  ref=film
  class="film"
  src="https://example.com/trailer.mp4"
  onPlay={() => { playing = true; }}
  onPause={() => { playing = false; }}
/>
<View onClick={() => { if (playing) film?.pause(); else void film?.play(); }}>
  <Text>playing ? 'Pause' : 'Play'</Text>
</View>
```

It has no buttons of its own: yours look the same everywhere. A `ref` gives you `play()`, `pause()`,
`currentTime`, `duration`, `paused` and `ended`, as on the web. Set `currentTime` to go somewhere.

- `autoPlay` starts it by itself. **A browser allows that only with `muted`.**
- `loop` starts it again at its end.
- `fit` is how it fills its size: `contain`, the default, `cover` or `fill`.
- `onTimeUpdate` tells you it has moved on: read `event.currentTarget.currentTime`.
- `onError` runs when it can't be played.
- `src` is an address on the internet. A film from your own files does not work on a phone yet.

**The desktop has no video yet.** The space stays empty there.

## A web page

```auwla
<WebView class="page" src="https://example.com/terms" aria-label="Terms" onLoad={() => { ready = true; }} />
```

It shows a page at an address, or one you have as text: `html="<h1>Hello</h1>"`.

- Give it a size.
- In a browser it is an `<iframe>`, and **many websites refuse to be shown in one**. The phone's own browser,
  which the app uses, shows them.
- For a link that leaves the app, use [a link](../features/links-out.md) instead.
- It is made for Android. On the desktop it may stay empty.
