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

let backend: SettingsBackend | null = null;

/** Install the host's way to open it. A native page does so before the app mounts; `null` takes it away. */
export function setSettingsBackend(installed: SettingsBackend | null): void {
  backend = installed;
}

/** Whether this device has a page of settings for the app: it is a phone, and this is its native app. */
export function canOpenSettings(): boolean {
  return backend !== null;
}

/** Open the app's page in the phone's settings. The app hears that the person came back by `visibilitychange`. */
export function openSettings(): Promise<void> {
  // The name in brackets is also how the native build finds that an app uses this (`native-apis.ts`).
  return backend?.openSettings()
    ?? Promise.reject(new Error('auwla: [auwla-permissions] this device has no page of settings for the app. Ask `canOpenSettings()` first.'));
}
