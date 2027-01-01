# The desktop window

`auwla desktop` opens the app in a [Lynxtron](https://lynxjs.org/lynxtron) window. The [guide](../../docs/native/desktop.md) says how to use
it. In `desktop/`:

| File | What it does |
| --- | --- |
| `desktop.js` | Opens the window |
| `app-host.js` | Loads the page, keeps its saved values, builds its menu bar |
| `host-network.js`, `cookies.js`, `cookie-rules.js`, `media-proxy.js` | The network |
| `host-calls.js` | The page's calls to the device |
| `device.js` | The PC's state: dark look, languages, network, reduced motion |
| `first-look.js`, `new-size.js` | When the window may be seen |
| `report.js` | What happened, for a window that closed |
| `packed.js` | The start of an installed app |

## The window appears with its page

Lynxtron's `ready-to-show` comes 150 ms before anything is painted, and a hidden window is never painted. So it is shown at once with
`opacity` 0, and becomes visible when the page says that it is drawn (`first-look.js`). **A frame that has begun is not on the screen
yet**: Lynx paints on another thread and tells nobody. It makes the picture of an element on that same thread, so the page asks for a
picture of a dot of 1 px, and the answer means that the page is there (`first-drawing.ts`). After 1.5 s the window comes anyway, in the
color of `background`.

That color also lies under the whole page (`DESKTOP_GROUND`), as the engine paints white first.

The desktop's Lynx does not know the window's size before the first layout, so the host sends it (`StartData.size`).

## A title bar of the page's own

`desktop: { titleBar: 'none' }` in `native.config.ts` ([how to draw one](../../docs/native/desktop.md#your-own-title-bar)). All of it is in
words that the web has:

| What the app writes | Whose name it is | What is behind it |
| --- | --- | --- |
| `app-region: drag` | Chrome's | Lynx's `-x-app-region` (`css-names.ts`) |
| `(display-mode: borderless)`, `window-controls-overlay` on a Mac | the web's | the window's options (`WITHOUT_BAR`), told to the page as `DeviceState.displayMode` |
| `(display-state: maximized)` | Chrome's | `DeviceState.displayState` |
| `env(titlebar-area-x)` | the web's | variables of the page, which only a Mac sets (`css-insets.ts`) |
| `window.minimize()`, `maximize()`, `restore()`, `close()` | Chrome's | `apis/window/` |

What Lynxtron 0.0.34 does with a window that has no frame, on Windows:

- `unmaximize()` changes nothing. `restore()` does it, and tells only of `resize`.
- A press that a program posts moves no window; a mouse does. So try a handle by hand.
- **Maximizing it shows a broken picture** for one to three frames, as Lynx draws late. So the window can't be seen until the page says
  that it is drawn at its new size (`new-size.js`). It is hidden as Windows says that it will move the window
  (`WM_WINDOWPOSCHANGING`); at `resize` it is one frame late.

## An app that people install

`auwla desktop --release` (`src/desktop/desktop-release.ts`) writes the app to `.auwla/desktop/`, and `electron-builder`, which the project
installs, packs it: an installer on Windows, a disk image on a Mac, an AppImage on Linux. Only the one for Windows has been tried.

- **Not Lynxtron's own packer**: it stops at the program's fuses, and no program of Lynxtron 0.0.34 or 0.0.35 has any.
- **The program is named `electron.exe` while it is packed**, or electron-builder puts the app's files where Lynxtron doesn't look.
- **`@lynx-js/lynxtron` goes along** in `resources/node_modules`. Without it an installed app opens no window and says nothing. A copy
  inside a project works by luck, so try an installer outside of one.
- The page can't be in an archive (`asar`), as Lynx opens its files by itself.

## Read why the desktop app closed

`auwla desktop` writes `.auwla/desktop-report.txt`: pages, clicks, mistakes and windows that are gone, each at once, as nothing can be
written after a crash. `desktop-report.ts` adds what the program printed and its exit code, with Windows' codes in words.
