import { inTemplate, type NativeElement } from '../element.ts';

export const webview: NativeElement = {
  name: 'webview',
  title: '<WebView>',
  usedAs: inTemplate('webview'),
  library: 'xelement-webview',
  behaviors: ['WebViewBehavior'],
};
