/** The PC's notifications (`desktop/host-calls.js`). */
import { Notification } from '@lynx-js/lynxtron';

/** The notifications shown, by the page's name for each. */
const shown = new Map();

/** The person allows an app's notifications in the system's own settings, which it does not say. */
const permission = () => (Notification.isSupported() ? 'granted' : 'denied');

export const state = permission;

export const methods = {
  ask: permission,
  permission,
  show({ key, title, body, silent }, window, tell) {
    shown.get(key)?.close();
    const notification = new Notification({ title, body, silent });
    shown.set(key, notification);
    notification.on('click', () => {
      shown.delete(key);
      window.show();
      window.focus();
      tell({ key });
    });
    notification.show();
  },
  close(key) {
    shown.get(key)?.close();
    shown.delete(key);
  },
};
