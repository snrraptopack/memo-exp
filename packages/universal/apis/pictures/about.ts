import type { NativeApi } from '../api.ts';

export const pictures: NativeApi = {
  name: 'pictures',
  title: 'drawImage',
  // Also as it is read by code that Auwla follows: `b(context, "drawImage")`.
  usedAs: {
    pattern: /(?:\.|["'])(?:drawImage|createPattern)\b|\bcreateImageBitmap\b|\bnew\s+(?:\w+\.)?Image\b|\bcreateElement["']?\)?\s*[(,[\s]*["']img["']/,
  },
  install: 'installPictures',
  javaClass: 'PicturesApi',
  permissions: [],
};
