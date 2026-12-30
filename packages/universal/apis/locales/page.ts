/**
 * Dates and numbers in the person's language: `Intl` and `toLocaleString` (`lynx/locales/`).
 *
 * They are in place as this module loads, which is before any of the app's, as an app may make a
 * formatter once at the top of a file. The host then says which languages the person reads.
 */
import { setHostLocales, type HostLocales } from '../../lynx/locales/data';
import { installIntl } from '../../lynx/locales/index';

if (__MAIN_THREAD__) {
  installIntl();
}

export function installLocales(_navigator: Record<string, unknown>, state: unknown): void {
  setHostLocales(state as HostLocales);
}
