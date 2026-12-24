import { inTemplate, type NativeElement } from '../element.ts';

export const video: NativeElement = {
  name: 'video',
  title: '<Video>',
  // The player behind an `<audio>` too (`sound.ts`).
  usedAs: inTemplate('(?:video|audio)'),
  library: 'xelement-video',
  behaviors: ['VideoBehavior'],
};
