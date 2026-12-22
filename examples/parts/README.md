# Parts

One screen with the parts of a phone app that are more than boxes and words, each in a file of its own:

| Part | File |
| --- | --- |
| Icons (`<svg>`) | [Icon.auwla](src/parts/Icon.auwla) |
| A bar that blurs what goes under it (`backdrop-filter`) | [App.auwla](src/App.auwla) |
| Pulling down for what is new (`onRefresh`) | [App.auwla](src/App.auwla) |
| Pages to swipe between (`<ScrollView pages>`) | [Slides.auwla](src/parts/Slides.auwla) |
| A sheet that comes up from below (`<Dialog>`) | [Note.auwla](src/parts/Note.auwla) |
| A film with buttons of the app's own (`<Video>`) | [Film.auwla](src/parts/Film.auwla) |
| A web page inside the app (`<WebView>`) | [Page.auwla](src/parts/Page.auwla) |

```powershell
auwla dev        # in the browser
auwla android    # on the phone
auwla android --watch    # there, with each change as you save it
```

[How to write each](../../verse/writing/components.md) is in the native docs.
