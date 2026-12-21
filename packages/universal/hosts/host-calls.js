/**
 * The desktop's answers to what a page asks of the app around it (`lynx/apis/host-calls.ts`), and
 * the links it opens outside the app (`lynx/open-link.ts`).
 *
 * A page is told which of these the desktop has, so one it lacks, such as sharing or vibration, is
 * missing from `navigator` as it is in a desktop browser.
 */
import { clipboard, shell } from '@lynx-js/lynxtron';

/** The channels of `lynx/apis/host-calls.ts` and `lynx/page.ts`. */
const HOST_CALL = 'host-call';
const HOST_ANSWER = 'host-answer';
const OPEN_LINK = 'open-link';

/** What a link may open. Any other, such as `file:`, could start a program on the PC. */
const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:', 'sms:']);

/** Each API's methods, by the name the page calls it by. */
const APIS = {
  clipboard: {
    write: (text) => {
      clipboard.writeText(text);
    },
    read: () => clipboard.readText(),
  },
};

/** The names of the APIs this host has, for the page's start data. */
export const HOST_APIS = Object.keys(APIS);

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
      const answer = await answerTo(message);
      if (!closed) {
        window.sendGlobalEvent(HOST_ANSWER, answer);
      }
    }
  });
}

/** The answer to one call: its value, or why there is none. */
async function answerTo({ id, api, method, value }) {
  try {
    const run = APIS[api]?.[method];
    if (run === undefined) {
      throw new Error(`the desktop app has no ${api}.${method}.`);
    }
    return { id, value: await run(value) ?? null };
  } catch (error) {
    return { id, error: { name: 'NotAllowedError', message: error instanceof Error ? error.message : String(error) } };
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
