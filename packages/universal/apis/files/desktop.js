/** Files the person picks on the PC (`desktop/host-calls.js`). */
import { dialog } from '@lynx-js/lynxtron';
import { MEDIA_TYPES, readPicked, takeFile } from './picked-files.js';

export const methods = {
  async pick({ accept, multiple }, window) {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      properties: ['openFile', ...(multiple ? ['multiSelections'] : [])],
      filters: filtersFor(accept),
    });
    return canceled ? [] : await Promise.all(filePaths.map((path) => takeFile(path)));
  },
  read: async (part) => (await readPicked(part)).toString('base64'),
  // A PC has no camera app to open, so the person picks a photo, as in a browser on a PC.
  photo: (_value, window) => methods.pick({ accept: 'image/*', multiple: false }, window),
};

/** The web's `accept`, such as `image/*,.pdf`, as the dialog takes it: a list of extensions. */
function filtersFor(accept) {
  const extensions = accept.split(',').map((part) => part.trim().toLowerCase()).filter((part) => part !== '').flatMap((part) => {
    if (part.startsWith('.')) {
      return [part.slice(1)];
    }
    const group = part.endsWith('/*') ? part.slice(0, -1) : undefined;
    return Object.entries(MEDIA_TYPES)
      .filter(([, type]) => (group === undefined ? type === part : type.startsWith(group)))
      .map(([extension]) => extension.slice(1));
  });
  return extensions.length === 0 ? [] : [{ name: 'Files', extensions }];
}
