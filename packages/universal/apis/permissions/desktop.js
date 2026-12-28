/** What the PC allows the app (`desktop/host-calls.js`). It asks the person nothing: what it has, it gives. */
import { state as notifications } from '../notification/desktop.js';

export const methods = {
  state(name) {
    if (name === 'notifications') {
      return notifications();
    }
    // The desktop's page has no `navigator.geolocation`.
    return name === 'geolocation' ? 'denied' : 'granted';
  },
};
