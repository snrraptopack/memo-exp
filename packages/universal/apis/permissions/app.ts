/**
 * The page of the phone's settings where the person can change what they allowed an app.
 *
 *     import { canOpenSettings, openSettings } from '@auwla/universal/permissions';
 *
 *     const { state } = await navigator.permissions.query({ name: 'geolocation' });
 *     if (state === 'denied' && canOpenSettings()) {
 *       await openSettings();
 *     }
 *
 * After a second no, a phone asks no more, and only this page can change it. A website has no such page to open, and neither
 * does the desktop's app, so on both `canOpenSettings` says no.
 */

/** How a host opens it. A native one installs its own with `setSettingsBackend`. */
export interface SettingsBackend {
  openSettings(): Promise<void>;
}

/**
 * Where the host's way to open it is, once it is installed. The native build finds by this name that an app uses either of the two
 * below (`about.ts`), which a variable of this module would not show it (`apis/unlock/app.ts`).
 */
const host = globalThis as { ['[auwla-permissions]']?: SettingsBackend | undefined };

/** Install the host's way to open it. A native page does so before the app mounts; `null` takes it away. */
export function setSettingsBackend(installed: SettingsBackend | null): void {
  host['[auwla-permissions]'] = installed ?? undefined;
}

/** Whether this device has a page of settings for the app: it is a phone, and this is its native app. */
export function canOpenSettings(): boolean {
  return host['[auwla-permissions]'] !== undefined;
}

/** Open the app's page in the phone's settings. The app hears that the person came back by `visibilitychange`. */
export function openSettings(): Promise<void> {
  return host['[auwla-permissions]']?.openSettings()
    ?? Promise.reject(new Error('auwla: this device has no page of settings for the app. Ask `canOpenSettings()` first.'));
}
