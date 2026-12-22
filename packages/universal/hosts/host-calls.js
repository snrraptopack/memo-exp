/**
 * The desktop's answers to what a page asks of the app around it (`lynx/apis/host-calls.ts`), and
 * the links it opens outside the app (`lynx/open-link.ts`).
 *
 * A page is told which of these the desktop has, so one it lacks, such as sharing or vibration, is
 * missing from `navigator` as it is in a desktop browser.
 */
import { randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { clipboard, dialog, Notification, shell } from '@lynx-js/lynxtron';
import { localeData } from './locale-data.js';

/** The channels of `lynx/apis/host-calls.ts` and `lynx/page.ts`. */
const HOST_CALL = 'host-call';
const HOST_ANSWER = 'host-answer';
const HOST_EVENT = 'host-event';
const OPEN_LINK = 'open-link';

/** What a link may open. Any other, such as `file:`, could start a program on the PC. */
const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:', 'sms:']);

/** The bytes of one piece of a file. A multiple of three, so that the pieces' base64 needs no padding. */
const PIECE = 192 * 1024;

/** The largest file taken: the page keeps files in memory. */
const LARGEST = 50 * 1024 * 1024;

/** The files picked that a page has not taken yet, by number. */
const pickedFiles = new Map();
let lastFile = 0;

/** The notifications shown, by the page's name for each. */
const notifications = new Map();

/**
 * Each API's methods, by the name the page calls it by. A method gets the page's value, the window
 * the page is in, and `tell(value)`, which sends the page something of that API later.
 */
const APIS = {
  clipboard: {
    write: (text) => {
      clipboard.writeText(text);
    },
    read: () => clipboard.readText(),
  },

  // The person allows an app's notifications in the system's own settings, which it does not say.
  notification: {
    ask: () => (Notification.isSupported() ? 'granted' : 'denied'),
    show({ key, title, body, silent }, window, tell) {
      notifications.get(key)?.close();
      const notification = new Notification({ title, body, silent });
      notifications.set(key, notification);
      notification.on('click', () => {
        notifications.delete(key);
        window.show();
        window.focus();
        tell({ key });
      });
      notification.show();
    },
    close(key) {
      notifications.get(key)?.close();
      notifications.delete(key);
    },
  },

  files: {
    async pick({ accept, multiple }, window) {
      const { canceled, filePaths } = await dialog.showOpenDialog(window, {
        properties: ['openFile', ...(multiple ? ['multiSelections'] : [])],
        filters: filtersFor(accept),
      });
      return canceled ? [] : await Promise.all(filePaths.map(describeFile));
    },
    async read({ file, from }) {
      const bytes = pickedFiles.get(file);
      if (bytes === undefined) {
        throw new Error('the file is gone.');
      }
      if (from + PIECE >= bytes.length) {
        pickedFiles.delete(file);
      }
      return bytes.subarray(from, from + PIECE).toString('base64');
    },
    // A PC has no camera app to open, so the person picks a photo, as in a browser on a PC.
    photo: (_value, window) => APIS.files.pick({ accept: 'image/*', multiple: false }, window),
  },

  // These two are only what a page gets as it starts (`hostApiStates`).
  locales: {},
  random: {},
};

/** The names of the APIs this host has, for the page's start data. */
export const HOST_APIS = Object.keys(APIS);

/** What a page must know of them as it starts (`StartData.apiStates`). */
export const hostApiStates = () => {
  const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
  return {
    notification: APIS.notification.ask(),
    locales: { languages: localeData([locale]), timeZone },
    random: [...randomBytes(32)],
  };
};

/** Answer the calls of the page in `window`, and open its links. */
export function serveHostCalls(window) {
  let closed = false;
  window.once('closed', () => {
    closed = true;
  });

  window.on('-lynx-message', async (channel, message) => {
    if (channel === OPEN_LINK) {
      openLink(message.url);
    } else if (channel === HOST_CALL) {
      const answer = await answerTo(message, window, (value) => {
        if (!closed) {
          window.sendGlobalEvent(HOST_EVENT, { api: message.api, value });
        }
      });
      if (!closed) {
        window.sendGlobalEvent(HOST_ANSWER, answer);
      }
    }
  });
}

/** The answer to one call: its value, or why there is none. */
async function answerTo({ id, api, method, value }, window, tell) {
  try {
    const run = APIS[api]?.[method];
    if (run === undefined) {
      throw new Error(`the desktop app has no ${api}.${method}.`);
    }
    return { id, value: await run(value, window, tell) ?? null };
  } catch (error) {
    return { id, error: { name: 'NotAllowedError', message: error instanceof Error ? error.message : String(error) } };
  }
}

/** The media types of the files people pick most, by their extension. */
const MEDIA_TYPES = {
  '.csv': 'text/csv',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.txt': 'text/plain',
  '.webp': 'image/webp',
  '.zip': 'application/zip',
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

/** Read a file, keep it for the page, and say what it is. */
async function describeFile(path) {
  if ((await stat(path)).size > LARGEST) {
    throw new Error(`${basename(path)} is larger than ${LARGEST / 1024 / 1024} MB.`);
  }
  const bytes = await readFile(path);
  pickedFiles.set(++lastFile, bytes);
  return { file: lastFile, name: basename(path), type: MEDIA_TYPES[extname(path).toLowerCase()] ?? '', size: bytes.length };
}

/** Open `url` in the app the person uses for it: their browser, their mail. */
function openLink(url) {
  if (URL.canParse(url) && LINK_PROTOCOLS.has(new URL(url).protocol)) {
    shell.openExternal(url).catch((error) => {
      console.error(`auwla: ${url} could not be opened: ${error.message}`);
    });
  } else {
    console.error(`auwla: a link to ${url} was not opened: it is no web, mail or phone address.`);
  }
}
