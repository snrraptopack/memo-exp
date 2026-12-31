import type { NativeApi } from '../api.ts';

export const files: NativeApi = {
  name: 'files',
  title: 'pickFiles and takePhoto',
  // In `app.ts`.
  usedAs: { text: '[auwla-files]' },
  install: 'installFiles',
  javaClass: 'FilesApi',
  swiftClass: 'FilesApi',
  // The phone's own picker and camera app do it, so none.
  permissions: [],
  // On an iPhone the camera is a screen of the app itself, and it asks the first time.
  iphoneAsks: { key: 'NSCameraUsageDescription', otherwise: 'To take a photo.' },
};
