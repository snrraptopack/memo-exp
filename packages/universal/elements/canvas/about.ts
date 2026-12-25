import type { NativeElement } from '../element.ts';

export const canvas: NativeElement = {
  name: 'canvas',
  title: '<canvas>',
  // The name of the element of ours, which `canvas.ts` makes. The build brings that file only to an app that needs it.
  usedAs: /["'`]auwla-canvas["'`]/,
  behaviors: ['CanvasBehavior'],
};
