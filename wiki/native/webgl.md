# WebGL on native

`canvas.getContext('webgl2')` and `'webgl'` on a native page, for an app's own drawing and for libraries such as three.js. Android has
it; the desktop and the iPhone do not yet. For apps it is written up in [docs-next](../../docs/native/ui-and-styling.md#webgl-and-threejs).

There is no browser behind it. The page writes down what is to be drawn, and a player in the platform's own language calls OpenGL ES 3
with it. The code is in [elements/webgl](../../packages/universal/elements/webgl).

```
the app ─▶ context.ts ─▶ commands.ts ─▶ a Device ─▶ the platform's player ─▶ the graphics chip
           all of WebGL   one list a      device.ts    android/Gl*.java
                          flush
```

## What is where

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

- **Everything that is WebGL is on the page's side, once.** What WebGL refuses and OpenGL ES does not is refused there, before it is
  written down: a draw without a program, an attribute without a buffer, elements past the end of their buffer. Some of these would end
  the app, as OpenGL ES reads whatever memory comes next.
- **A frame is one call.** All that a page wrote goes with the flush. A question (`getError()`, `readPixels()`, a program's uniforms)
  first tells what is written and then waits, so whatever can be answered on the page is. A program is asked about once after its link.
- **A command's number is its place in `LIST`.** Add new ones at the end. [webgl-players.test.ts](../../packages/universal/tests/webgl-players.test.ts)
  holds every player against that list, its numbers and what each command takes.
- **A page asks for no new frame while the one before the last is still being drawn** (`Device.isBehind`, `holdFramesWhile` in
  [frames.ts](../../packages/universal/lynx/web-platform/frames.ts)), as in a browser. Its `requestAnimationFrame` callback waits, and the page has time
  for a touch. Before, the page's own thread waited for the graphics chip, and a phone said that the app does not respond.
- **Take the place in the list before writing into it** (`Commands.add`). `start` may give the list more memory, and what was written into the old one is
  lost: from 4,096 words in a frame, some commands were missing.
- **A context rests while its canvas is off the page** (`living.ts`, the question `rest`). Half a second after the canvas left, the player
  is told all that was written down and lets go of the memory that it draws the canvas in, about 45 MB for a view as wide as a phone. It
  takes that again with the next command. Two things made this necessary. What a renderer gives back as it is closed was only written down,
  and went with the next frame, which never came. And the context itself goes once nobody has it, but Lynx's engine finds that out only after
  the page has made many new objects. So a phone kept the memory of the views before the one that a person looked at. A canvas with
  `preserveDrawingBuffer`, or with something drawn that is yet to be shown, does not rest.
- **Android draws in a thread of its own.** The canvas is shown as a picture of the canvas element, so round
  corners, borders, opacity and what lies over it work as with any element.
- **The page draws straight into that picture where it can** (`isDirect` in `GlContext.java`), which is OpenGL's own framebuffer, 0. The
  chip smooths the edges as it draws, and nothing is copied. Until 2026-12-31 every canvas was a framebuffer of ours, copied twice after
  each frame. That way is still there for `preserveDrawingBuffer`, for `premultipliedAlpha: false`, before Android 10, and where a
  context finds at its beginning that it cannot read back what it drew (`tryDirect`). A command names the canvas's parts as a
  framebuffer has them, `COLOR_ATTACHMENT0` for `BACK`, and the player turns that back where the canvas has other names (`part`).
- **A canvas may have more than was asked for, and hides it.** Phones hardly offer depths without a stencil, and that is what three.js
  asks for. So `enable(STENCIL_TEST)` waits until something else than the canvas is drawn on, and `STENCIL_BITS` is 0, as in a browser.
- **What a scene calls for each of its shapes takes no list of arguments.** `Commands.add(number, ...values)` made an array and called
  `set` for a single number. `one`, `two` and the draws write their words themselves. Of the time that three.js takes for a frame of 150
  shapes, our part went from 2.1 to 1.7 ms on a PC without a JIT; three.js's own is 5.2.

## What Lynx 4.3 does not let through

The page's main thread cannot hand memory to the phone or be handed any. It can only pass texts, numbers and lists of them:

- **Going out**, `Value::ToLepusValue` drops an `ArrayBuffer` and logs `not support type:12`. So the commands go as a text with one byte in
  each character. A text ends at its first zero, so a zero goes as 256, and the player takes the low eight bits.
- **Coming in**, `byte[]` becomes a value that the page cannot read. So bytes come as JSON with a whole number for each four of them.

Timed on the emulator, for each four bytes: 0.15 µs to make the characters, 0.5 to change the zeros, 0.2 to hand them over. A list of
numbers took 1.3. `replaceAll` with a regular expression took 7.6, so do not use one there. The newest Lynx makes an `ArrayBuffer` of
`byte[]`. Look at both again with each new version, in `answerFrom` and `textOf` (`element-device.ts`).

Also, an element can answer only after Lynx's first flush. So an app that has WebGL is flushed once before it is built (`open()`).

## Another platform

1. **A player**: a class that reads the commands (`commands.ts` says how they are written) and calls OpenGL ES 3, or ANGLE where the
   system has none. It answers the questions that Android's `GlAnswers.java` answers, in the same form. Name it in `PLAYERS` in
   `webgl-players.test.ts`.
2. **A way from the page**, in `deviceHere()` (`webgl.ts`). An iPhone takes elements of ours, so `ElementDevice` serves it as it is. The
   desktop's Lynx takes none, and a page there has no call to its host that answers at once. It needs a `Device` of its own once there is one.
3. **`place` on that platform's `Board`** (`elements/canvas/board.ts`), so that a canvas can show what is drawn.
4. Its line in `ios/compared.ts`, for the iPhone.

## Checked

On the Android emulator (Android 16, graphics in software): 521 checks that draw and read pixels back, in both versions, after a rest, and
for 16 kinds of canvas: with and without `antialias`, `alpha`, `depth`, `stencil`, `premultipliedAlpha` and `preserveDrawingBuffer`, each read
by `readPixels`, into a buffer, by `copyTexImage2D`, `blitFramebuffer` and `drawImage`, and with another size. And a scene of three.js 0.180 with lights, shadows, a `CanvasTexture`, 40 instances, `drawImage()` of it, `toBlob()` and changes
of size. A frame of that scene is one call with 1.3 kB, which takes 1 ms, after 3 to 6 ms in three.js.

On a phone (Nokia G21, Android 13, 720 × 1600, 90 Hz), a three.js box of falling shapes with shadows, in pictures a second. "Copied twice"
is the way until 2026-12-31, "straight" the present one. Chrome drew the web build of the same app on the same phone:

| Shapes | Drawn | Copied twice | Straight | Chrome |
| --- | --- | --- | --- | --- |
| 20 | each by itself | 33 | 54 to 55 | |
| 60 | each by itself | 28 to 29 | 37 to 42 | 65 to 70 |
| 150 | each by itself | 19 | 17 to 20 | 60 to 66 |
| 150 | one `InstancedMesh` for each form | 25 to 26 | 34 to 35 | 41 |
| 400 | each by itself | 8 | not measured | 35 to 41 |
| 400 | one `InstancedMesh` for each form | 19 | 18 to 19 | 39 |

The graphics chip was the limit up to about 60 shapes. From 150 on it is JavaScript, which Lynx's engine only interprets: a frame took 17 ms
of it for 60 shapes and 37 ms for 150, and about 5 ms for both in Chrome, which compiles it. A draw costs three.js about 0.1 ms here. Many
equal shapes belong in an `InstancedMesh`.

**Not checked yet**: Android before 10 (`glReadPixels` instead of a shared picture), and compressed textures.

## A scene inside a component

Write the scene where you like: in a component, at the top of its file, or in a file of its own. Until 2026-12-31 the same three.js loop
took about 400 ms a frame on the emulator inside a component's module, and 3 to 6 ms in a file that Auwla does not compile. Auwla's
runtime compared what `renderer`, `scene` and `camera` held before and after each call, to see whether a view has to change. It now
compares only what the page shows, and a scene is shown by its canvas alone. It was never about WebGL: a map or an editor had the same
cost, on the web too. See [Large library objects](../compiler/handlers.md#large-library-objects).
