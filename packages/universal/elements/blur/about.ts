import type { NativeElement } from '../element.ts';

export const blur: NativeElement = {
  name: 'blur',
  title: 'backdrop-filter',
  usedAs: 'blurs',
  library: 'xelement-blur-view',
  behaviors: ['BlurBehavior'],
};
