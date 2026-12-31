/** What an app is on either phone, for `auwla android` and `auwla ios`: its id, and how its page keeps clear of the phone's bars. */
import type { NativeBuild } from '../build/native-build.ts';
import type { NativeSettings } from '../build/native-config.ts';
import { appName } from './run-app.ts';

/** The app's id on the phone: its own, or one made of its name. */
export function idOf(root: string, settings: NativeSettings): string {
  return settings.id ?? applicationId(appName(root));
}

/**
 * The app's id on the phone, which names one app among all others: `dev.auwla.app.<name>`. Each
 * part of an id is lowercase letters, digits and `_`, and starts with a letter.
 */
export function applicationId(name: string): string {
  const plain = name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  return `dev.auwla.app.${/^[a-z]/.test(plain) ? plain : `app_${plain}`}`;
}

/** The settings of an app whose page may be kept between the phone's bars although it asks for the whole screen. */
export type ClearSettings = NativeSettings & { readonly leftNoRoom?: true };

/** What to say of an app that asks for the whole screen and does not leave room for the bars. */
export const NO_ROOM = [
  'Your app has `edgeToEdge: true`, but its styles never leave room for the clock and the battery, so the page stays below them.',
  'To fill the whole screen, add this to what is at the top of your pages: `padding-top: env(safe-area-inset-top)`.',
].join('\n');

/**
 * The settings, with the page kept between the phone's bars when it would run under them unprepared: the app asks for
 * the whole screen (`edgeToEdge`), and no style of it leaves room at the top.
 */
export function keepClear(settings: NativeSettings, { leavesRoom }: Pick<NativeBuild, 'leavesRoom'>): ClearSettings {
  return settings.edgeToEdge && !leavesRoom ? { ...settings, edgeToEdge: false, leftNoRoom: true } : settings;
}
