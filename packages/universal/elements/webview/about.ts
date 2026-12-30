import { inTemplate, type NativeElement } from '../element.ts';

export const webview: NativeElement = {
  name: 'webview',
  title: '<iframe>',
  usedAs: inTemplate('iframe'),
  library: 'xelement-webview',
  behaviors: ['WebViewBehavior'],
};
