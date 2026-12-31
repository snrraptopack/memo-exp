import type { NativeApi } from '../api.ts';

export const download: NativeApi = {
  name: 'download',
  title: 'download',
  // `<a download="notes.txt">` and `link.setAttribute('download', name)` are both `"download", …` in compiled code.
  usedAs: { pattern: /\.download\s*=(?!=)|["'`]download["'`]\s*,/ },
  install: 'installDownload',
  javaClass: 'DownloadApi',
  swiftClass: 'DownloadApi',
  permissions: [],
};
