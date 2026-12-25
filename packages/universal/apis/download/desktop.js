/** Files the page has the person keep, on the PC (`desktop/host-calls.js`): they say where to. */
import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dialog } from '@lynx-js/lynxtron';
import { fetchWithCookies } from '../../desktop/host-network.js';
import { nameFor } from './file-name.js';

export const methods = {
  async save({ address, name }, window, _tell, cookies) {
    // Node's `fetch` reads a `data:` address too, which no cookie goes with.
    const which = address.startsWith('data:') ? 'omit' : 'same-origin';
    const { response } = await fetchWithCookies({ url: address, method: 'GET', headers: [], cookies: which }, cookies);
    if (!response.ok) {
      throw new Error(`the server answered ${response.status}.`);
    }

    const { canceled, filePath } = await dialog.showSaveDialog(window, { defaultPath: nameFor(name, address, response.headers) });
    if (canceled || !filePath) {
      await response.body?.cancel();
      return;
    }
    await write(response, filePath);
  },
};

/** Write it beside its place first, so that one that ends too early leaves nothing half there. */
async function write(response, path) {
  const part = `${path}.part`;
  try {
    await pipeline(response.body === null ? Readable.from([]) : Readable.fromWeb(response.body), createWriteStream(part));
    await rename(part, path);
  } catch (error) {
    await rm(part, { force: true });
    throw error;
  }
}
