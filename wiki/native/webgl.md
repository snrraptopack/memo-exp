# WebGL on native

`canvas.getContext('webgl2')` and `'webgl'` on a native page, for an app's own drawing and for libraries such as three.js. Android has it; the
desktop and the iPhone do not yet ([guide](../../docs/native/ui-and-styling.md#webgl-and-threejs)).

There is no browser behind it. The page writes down what is to be drawn, and a player in the platform's own language calls OpenGL ES 3 with
it. The code is in `elements/webgl/`.

```
the app ─▶ context.ts ─▶ commands.ts ─▶ a Device ─▶ the platform's player ─▶ the graphics chip
           all of WebGL   one list a      device.ts    android/Gl*.java
                          flush
```

| File | What it does |
| --- | --- |
| `webgl.ts` | chooses the device, and gives a canvas its context |
| `context.ts`, `context-2.ts` | the functions of both versions, and those of the second alone |
| `uploads.ts` | pixels and pictures for textures |
| `extensions.ts` | `getExtension()`, by what OpenGL ES 3 and the device have |
| `living.ts` | which contexts there are, and when each rests or goes |
| `commands.ts` | the list of commands, with a number and a shape for each |
| `device.ts` | the few functions that a platform brings |
| `element-device.ts` | the way to a phone's player: a hidden element with one method |
| `android/` | Android's player |

## Rules

- **Everything that is WebGL is on the page's side, once.** What WebGL refuses and OpenGL ES does not is refused there, before it is written
  down: a draw without a program, elements past the end of their buffer. Some of these would end the app.
- **A frame is one call.** All that a page wrote goes with the flush. A question (`getError()`, `readPixels()`) first tells what is written and
  then waits, so whatever can be answered on the page is.
- **A command's number is its place in `LIST`.** Add new ones at the end. `tests/webgl-players.test.ts` holds every player against that list.
- **Take the place in the list before writing into it** (`Commands.add`). `start` may give the list more memory, and what was written into the
  old one is lost.
- **What a scene calls for each of its shapes takes no list of arguments.** `one`, `two` and the draws write their words themselves.
- **A page asks for no new frame while the one before the last is still being drawn** (`Device.isBehind`, `holdFramesWhile`), as in a browser.
  Otherwise the page's own thread waits for the graphics chip, and a phone says that the app does not respond.
- **A context rests while its canvas is off the page** (`living.ts`). Half a second after the canvas left, the player lets go of the memory it
  draws in, about 45 MB for a view as wide as a phone, and takes it again with the next command. Lynx's engine finds out too late that nobody
  has a context. A canvas with `preserveDrawingBuffer`, or with something drawn that is yet to be shown, does not rest.
- **Android draws in a thread of its own**, into the picture of the canvas element, so round corners, opacity and what lies over it work as
  with any element.
- **The page draws straight into that picture where it can** (`isDirect`, `GlContext.java`). The other way, through a framebuffer that is
  copied, is for `preserveDrawingBuffer`, `premultipliedAlpha: false`, Android before 10, and a context that cannot read back what it drew
  (`tryDirect`). The player turns the names of the canvas's parts to fit (`part`).
- **A canvas may have more than was asked for, and hides it.** Phones hardly offer depths without a stencil, so `enable(STENCIL_TEST)` waits until
  something else than the canvas is drawn on, and `STENCIL_BITS` is 0.
- **A scene may stand anywhere**, in a component too. Auwla does not look through what `renderer` and `scene` hold
  ([large library objects](../compiler/handlers.md#large-library-objects)).

## What Lynx 4.3 does not let through

The page's main thread can only pass texts, numbers and lists of them:

- **Going out**, an `ArrayBuffer` is dropped (`not support type:12`). So the commands go as a text with one byte in each character. A text
  ends at its first zero, so a zero goes as 256, and the player takes the low eight bits.
- **Coming in**, `byte[]` becomes a value that the page cannot read. So bytes come as JSON with a whole number for each four of them.

Do not use `replaceAll` with a regular expression there: it is fifteen times as slow. Look at both again with each new version of Lynx, in
`answerFrom` and `textOf` (`element-device.ts`).

An element can answer only after Lynx's first flush, so an app that has WebGL is flushed once before it is built (`open()`).

## Another platform

1. **A player**: a class that reads the commands (`commands.ts` says how they are written) and calls OpenGL ES 3, or ANGLE where the system has
   none. It answers the questions that Android's `GlAnswers.java` answers, in the same form. Name it in `PLAYERS` in `webgl-players.test.ts`.
2. **A way from the page**, in `deviceHere()` (`webgl.ts`). An iPhone takes elements of ours, so `ElementDevice` serves it as it is. The
   desktop's Lynx takes none, and a page there has no call to its host that answers at once. It needs a `Device` of its own once there is one.
3. **`place` on that platform's `Board`** (`elements/canvas/board.ts`), so that a canvas can show what is drawn.
4. Its line in `ios/compared.ts`, for the iPhone.

## How fast it is

A three.js box of falling shapes with shadows, on a Nokia G21, in frames a second. Chrome drew the web build of the same app on the same
phone:

| Shapes | Drawn | The app | Chrome |
| --- | --- | --- | --- |
| 20 | each by itself | 54 to 55 | |
| 60 | each by itself | 37 to 42 | 65 to 70 |
| 150 | each by itself | 17 to 20 | 60 to 66 |
| 150 | one `InstancedMesh` for each form | 34 to 35 | 41 |
| 400 | one `InstancedMesh` for each form | 18 to 19 | 39 |

The graphics chip is the limit up to about 60 shapes, and from 150 on it is JavaScript, which Lynx's engine only interprets. A draw costs
three.js about 0.1 ms there, so many equal shapes belong in an `InstancedMesh`.

**Not checked**: Android before 10, and compressed textures.
