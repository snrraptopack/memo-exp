/**
 * The styles that Lynx draws. A library asks an element for them before it uses one: `'transform' in element.style`. It
 * takes another way when the answer is no, or a name of old, such as `WebkitTransform`.
 *
 * They are the names in Lynx's own encoder (`lepus.node` of `@lynx-js/tasm` 0.0.49), without those that only Lynx has, and
 * without `perspective`, which it takes and does not draw. Read them anew with each version of Lynx.
 */
const NAMES = `
  align-content align-items align-self animation animation-delay animation-direction animation-duration
  animation-fill-mode animation-iteration-count animation-name animation-play-state animation-timing-function
  aspect-ratio background background-clip background-color background-image background-origin background-position
  background-repeat background-size border border-bottom border-bottom-color border-bottom-left-radius
  border-bottom-right-radius border-bottom-style border-bottom-width border-color border-end-end-radius
  border-end-start-radius border-inline-end-color border-inline-end-style border-inline-end-width
  border-inline-start-color border-inline-start-style border-inline-start-width border-left border-left-color
  border-left-style border-left-width border-radius border-right border-right-color border-right-style
  border-right-width border-start-end-radius border-start-start-radius border-style border-top border-top-color
  border-top-left-radius border-top-right-radius border-top-style border-top-width border-width bottom box-shadow
  box-sizing caret-color clip-path color column-gap content cursor direction display filter flex flex-basis
  flex-direction flex-flow flex-grow flex-shrink flex-wrap font-family font-feature-settings font-optical-sizing
  font-size font-style font-variation-settings font-weight gap grid-auto-columns grid-auto-flow grid-auto-rows
  grid-column grid-column-end grid-column-start grid-row grid-row-end grid-row-start grid-template-columns
  grid-template-rows height hyphens image-rendering inset-inline-end inset-inline-start justify-content justify-items
  justify-self left letter-spacing line-height margin margin-bottom margin-inline-end margin-inline-start margin-left
  margin-right margin-top mask mask-clip mask-composite mask-image mask-origin mask-position mask-repeat mask-size
  max-height max-width min-height min-width offset-distance offset-path offset-rotate opacity order outline
  outline-color outline-style outline-width overflow overflow-x overflow-y padding padding-bottom padding-inline-end
  padding-inline-start padding-left padding-right padding-top pointer-events position right row-gap text-align
  text-decoration text-decoration-color text-decoration-thickness text-indent text-overflow text-shadow text-stroke
  text-stroke-color text-stroke-width top transform transform-origin transition transition-delay transition-duration
  transition-property transition-timing-function vertical-align visibility white-space width word-break z-index
`;

let known: ReadonlySet<string> | undefined;

/** Whether Lynx draws the style with this name, as CSS writes it: `background-color`. */
export function isDrawnStyle(name: string): boolean {
  // The three are drawn as a part of the `transform` (`lynx/styles/own-moves.ts`).
  known ??= new Set([...NAMES.trim().split(/\s+/), 'translate', 'rotate', 'scale']);
  return known.has(name);
}

/** Those asked for before, as a library asks for the same few in every frame. */
const cssNames = new Map<string, string>();

/** The name that CSS has for a field of `style`: `backgroundColor` is `background-color`. */
export function cssName(field: string): string {
  if (field.startsWith('--')) {
    return field;
  }
  let name = cssNames.get(field);
  if (name === undefined) {
    cssNames.set(field, name = field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
  }
  return name;
}
