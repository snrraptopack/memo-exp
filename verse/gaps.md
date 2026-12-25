# Gaps to close

What a native app draws differently from a browser, or not at all, and how it could be closed. It is for whoever works on
Auwla. Once one is closed, remove its section here, and change what
[Draw on a canvas](./writing/html.md#draw-on-a-canvas) says about it.

The larger things that are missing, such as iPhone, are in [What does not work yet](./reference/limits.md). How the canvas
works inside is in [wiki7](../wiki7/html-elements.md#canvas).

**None of the ways below has been tried yet.** They are in the order to take them, the smallest first.

| | Where | Can we close it? |
| --- | --- | --- |
| [An `<image>` in an `<svg>`](#an-image-in-an-svg-has-the-wrong-size) | desktop | yes |
| [A JPEG from `toDataURL()`](#todataurl-gives-no-jpeg) | desktop | yes |
| [Arabic, pairs of letters, `.otf` fonts](#arabic-pairs-of-letters-and-otf-fonts) | desktop | yes, the most work |
| [Emoji in colour](#emoji-have-one-colour) | desktop | yes |
| [`filter`](#filter-on-a-canvas) | both | yes |
| [An `<svg>` on a canvas](#an-svg-drawn-on-a-canvas) | both | yes |
| [A `<video>` on a canvas](#a-video-drawn-on-a-canvas) | both | not known |
| [A mask within a mask](#a-mask-whose-shapes-have-a-mask) | desktop | only with a fix in Lynx |
| [WebGL](#webgl) | both | not on the desktop today |

## An `<image>` in an `<svg>` has the wrong size

**Now.** In an app's own `<svg>` on the desktop, an `<image>` whose size is not that of its file is made larger or smaller
twice, and its `x` and `y` count for nothing. A picture that is drawn on a canvas is right.

**How.** A canvas knows the size of the file, so it writes that size and a transform. An `<svg>` can ask the desktop's host for
it too (`packages/universal/apis/pictures/`), and be drawn again once the answer is there (`elements/svg/drawing.ts`).

## `toDataURL()` gives no JPEG

**Now.** On the desktop `toDataURL('image/jpeg')` gives a PNG. `toBlob()` gives the JPEG.

**How.** It has to answer at once, and the host cannot. So the page needs a small JPEG encoder of its own, beside
`elements/canvas/png.ts`. Measure it on a large canvas: Lynx only interprets the code.

## Arabic, pairs of letters, and `.otf` fonts

**Now.** On a desktop canvas letters stand one after the other, each as wide as its font says. So the letters of Arabic do not
join, and pairs such as `AV` are not set closer. A font with `CFF` outlines, as most `.otf` files are, is passed over for
another.

**How.** Three things are missing: the order of a text that runs from right to left, the font's own rules for joining and for
pairs (`GSUB`, `GPOS`), and `CFF` outlines. Try HarfBuzz in the desktop's host first, which may do all but the order. Weigh its
size against reading the tables ourselves in `apis/letters/font-file.js`.

## Emoji have one colour

**Now.** On a desktop canvas an emoji is drawn as its outline, in the colour of the text.

**How.** The emoji font of Windows keeps each one as layers, with a colour for each (`COLR`, `CPAL`). Read them, and paint a
shape for each layer. The font of a Mac keeps pictures instead, which `drawImage()` could take.

## `filter` on a canvas

**Now.** `pen.filter = 'blur(4px)'` does nothing.

**How.** The desktop's Lynx has filters for blur and colours, which shadows use already. `elements/canvas/raster.ts` needs the
same for reading pixels. Android's own canvas can blur and change colours, and the rest can work on the pixels there. Keep a
filter's area small: Lynx leaves out one that is much larger than the screen.

## An `<svg>` drawn on a canvas

**Now.** `drawImage()` of an `<svg>` throws an error that says what a canvas does draw.

**How.** On the desktop the text of the `<svg>` can go into the drawing as it is. Android has to make a picture of it first.

## A `<video>` drawn on a canvas

**Now.** `drawImage()` of a `<video>` throws the same error.

**How.** Find out first whether Android's player can give the frame that it shows. Films do not play on the desktop yet.

## A mask whose shapes have a mask

**Now.** In an app's own `<svg>` on the desktop, a `<mask>` does nothing if a shape in it has a mask itself. Draw it on a
canvas instead.

**How.** No way of writing it helped, as Lynx itself gets it wrong. Report it there, with a small example. Few drawings have one.

## WebGL

**Now.** `getContext('webgl')` gives `null`.

**How.** The desktop's Lynx (Lynxtron 0.0.34) takes no element of ours, so there is nothing to draw on. Android could have one.
Wait until the desktop can too, or until an app needs it. Look again with each new version of Lynxtron.
