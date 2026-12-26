/**
 * `navigator`: whether there is a network, and the languages the person reads. What else the host can do is added to it as
 * the page starts, `navigator.share` and the like (`apis/`). So an app asks for it as in a browser: `'share' in navigator`.
 */
import { currentLanguages, deviceNow } from './device';

export const navigator = {
  userAgent: 'Auwla',
  get onLine(): boolean {
    return deviceNow().online;
  },
  get language(): string {
    return currentLanguages()[0]!;
  },
  get languages(): readonly string[] {
    return currentLanguages();
  },
};
