/** The PC's clipboard (`desktop/host-calls.js`). */
import { clipboard } from '@lynx-js/lynxtron';

export const methods = {
  write: (text) => {
    clipboard.writeText(text);
  },
  read: () => clipboard.readText(),
};
