import type { NativeApi } from '../api.ts';

export const pictures: NativeApi = {
  name: 'pictures',
  title: 'drawImage',
  // Also as it is read by code that Auwla follows: `b(context, "drawImage")`. And with WebGL (`elements/webgl/`), which has
  // pictures for its textures, and whose libraries make them in ways of their own: three.js passes the tag to a function.
  usedAs: {
    // In what places the pictures of an `<svg>` (`elements/svg/pictures.ts`).
    text: 'pictures in drawings',
    pattern: /(?:\.|["'])(?:drawImage|createPattern)\b|\bcreateImageBitmap\b|\bnew\s+(?:\w+\.)?Image\b|\bcreateElement["']?\)?\s*[(,[\s]*["']img["']|["'`]auwla-webgl["'`]/,
  },
  install: 'installPictures',
  javaClass: 'PicturesApi',
  swiftClass: 'PicturesApi',
  permissions: [],
};
