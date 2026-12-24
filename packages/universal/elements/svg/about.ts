import { inTemplate, type NativeElement } from '../element.ts';

export const svg: NativeElement = {
  name: 'svg',
  title: '<svg>',
  usedAs: inTemplate('svg'),
  library: 'xelement-svg',
  // Lynx's draws with native code it has for phones only. This one draws on the emulator (`EmulatorSvg`).
  debugNeeds: ['com.caverock:androidsvg-aar:1.4'],
  behaviors: ['SvgBehavior'],
};
