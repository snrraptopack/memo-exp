import type { NativeApi } from '../api.ts';

export const files: NativeApi = {
  name: 'files',
  title: 'pickFiles and takePhoto',
  // In `app.ts`.
  usedAs: { text: '[auwla-files]' },
  install: 'installFiles',
  javaClass: 'FilesApi',
  // The phone's own picker and camera app do it, so none.
  permissions: [],
};
