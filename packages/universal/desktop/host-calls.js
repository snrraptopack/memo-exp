/**
 * The desktop's answers to what a page asks of the app around it (`lynx/host/host-calls.ts`), and
 * the links it opens outside the app (`lynx/pages/open-link.ts`).
 *
 * A page is told which of these the desktop has, so one it lacks, such as sharing or vibration, is
 * missing from `navigator` as it is in a desktop browser.
 */
import { shell } from '@lynx-js/lynxtron';
import * as clipboard from '../apis/clipboard/desktop.js';
import * as download from '../apis/download/desktop.js';
import * as files from '../apis/files/desktop.js';
import * as letters from '../apis/letters/desktop.js';
import * as locales from '../apis/locales/desktop.js';
import * as notification from '../apis/notification/desktop.js';
import * as permissions from '../apis/permissions/desktop.js';
import * as pictures from '../apis/pictures/desktop.js';
import * as plugins from '../apis/plugins/desktop.js';
import * as random from '../apis/random/desktop.js';
import * as ownWindow from '../apis/window/desktop.js';

/** The channels of `lynx/host/host-calls.ts` and `lynx/page.ts`. */
const HOST_CALL = 'host-call';
const HOST_ANSWER = 'host-answer';
const HOST_EVENT = 'host-event';
const OPEN_LINK = 'open-link';

/** What a link may open. Any other, such as `file:`, could start a program on the PC. */
const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:', 'sms:']);

/**
 * What the desktop has, by the name the page calls each by. Each module gives
 *
 *     methods    what the page can call. A method gets the page's value, the window the page is in,
 *                `tell(value)`, which sends the page something of that API later, and the app's
 *                cookies (`cookies.js`)
 *     state()    what a page must know of it as it starts, if anything
 *     closed()   if it has something to end with the window
 */
const APIS = { clipboard, notification, permissions, files, locales, random, download, pictures, letters, window: ownWindow, plugins };

/** The names of the APIs this host has, for the page's start data. */
export const HOST_APIS = Object.keys(APIS);

/** What a page must know of them as it starts (`StartData.apiStates`). */
export function hostApiStates() {
  const withState = Object.entries(APIS).filter(([, api]) => api.state !== undefined);
  return Object.fromEntries(withState.map(([name, api]) => [name, api.state()]));
}

/** Answer the calls of the page in `window`, and open its links. `cookies` is the app's jar (`cookies.js`). */
export function serveHostCalls(window, cookies) {
  let closed = false;
  window.once('closed', () => {
    closed = true;
    Object.values(APIS).forEach((api) => api.closed?.());
  });

  window.on('-lynx-message', async (channel, message) => {
    if (channel === OPEN_LINK) {
      openLink(message.url);
    } else if (channel === HOST_CALL) {
      const answer = await answerTo(message, window, (value) => {
        if (!closed) {
          window.sendGlobalEvent(HOST_EVENT, { api: message.api, value });
        }
      }, cookies);
      if (!closed) {
        window.sendGlobalEvent(HOST_ANSWER, answer);
      }
    }
  });
}

/** The answer to one call: its value, or why there is none. */
async function answerTo({ id, api, method, value }, window, tell, cookies) {
  try {
    const run = APIS[api]?.methods[method];
    if (run === undefined) {
      throw new Error(`the desktop app has no ${api}.${method}.`);
    }
    return { id, value: await run(value, window, tell, cookies) ?? null };
  } catch (error) {
    return { id, error: { name: error instanceof Error && error.name !== 'Error' ? error.name : 'NotAllowedError', message: error instanceof Error ? error.message : String(error) } };
  }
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
