import type { NativeElement } from '../element.ts';

export const webgl: NativeElement = {
  name: 'webgl',
  title: "getContext('webgl')",
  // The element that takes what is drawn to the phone's graphics chip (`element-device.ts`). It comes with that file.
  usedAs: /["'`]auwla-webgl["'`]/,
  behaviors: ['GlBehavior'],
  notOnIphone: true,
};
