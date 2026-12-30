# Parts

One screen with the parts of a phone app that are more than boxes and words, each in a file of its own:

| Part | File |
| --- | --- |
| Icons (`<svg>`) | [Icon.auwla](src/parts/Icon.auwla) |
| A bar that blurs what goes under it (`backdrop-filter`) | [App.auwla](src/App.auwla) |
| Pulling down for what is new (`onRefresh`) | [App.auwla](src/App.auwla) |
| Pages to swipe between (`scroll-snap-type`) | [Slides.auwla](src/parts/Slides.auwla) |
| A sheet that comes up from below (`<dialog>`) | [Note.auwla](src/parts/Note.auwla) |
| A film with buttons of the app's own (`<video>`) | [Film.auwla](src/parts/Film.auwla) |
| A web page inside the app (`<iframe>`) | [Page.auwla](src/parts/Page.auwla) |

```powershell
auwla dev        # in the browser
auwla android    # on the phone
auwla android --watch    # there, with each change as you save it
```

How to write each is in the native docs: [scrolling and swiping](../../verse/writing/scrolling.md),
[icons](../../verse/writing/pictures.md#icons-and-drawings), [sheets](../../verse/writing/dialogs.md) and
[films and web pages](../../verse/writing/video-and-web-pages.md).
