/**
 * Huddle's check: the full-stack app on the desktop, against its real server.
 *
 *     lynxtron tests/smoke/huddle-smoke.js --bundle <file>    (run by `run.ts`: `bun run smoke`)
 *
 * `run.ts` builds Huddle first, with `universal: true`: its server (`tests/fixtures/huddle/
 * dist/server.js`) and its Lynx bundle with these checks. This script starts the server with Bun,
 * then opens two windowless windows of the desktop app on it, as two
 * people would. It checks, in order:
 *
 * 1. The first window's channel list arrives from the server, and its name is typed.
 * 2. A tap on a channel opens the channel's page (the router, through `<a route-to>`), which
 *    loads its messages.
 * 3. A message sent from that window reaches the server and shows, and the field empties.
 * 4. A second window opened at `/channels/general` shows that message too.
 * 5. A message sent by someone else (this script, posting to the server as a browser would)
 *    reaches both windows by itself: live data.
 * 6. The back link shows the list again, with that message as the channel's preview.
 * 7. The system's back button, as the Android app sends it (`back` in the page's data), goes back
 *    a page in the first window, from the channel opened again to the list. The second window opened
 *    at the channel, so it has nothing to go back to: its page asks the host to leave the app
 *    instead.
 * 8. Each window's live data went over a WebSocket (`/_aw/live`), not a streamed response: the
 *    script watches what each page asks the host's network for.
 *
 * 9. A page started again on the pages an earlier one reported, as `auwla android --watch` does for
 *    each change, shows the channel that one was on, and back leads to the list.
 *
 * Each window's main thread reports what it saw (`huddle-probe.ts`); this script compares the
 * report with what each step must show, and fails with the differences.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { app, lynxBridge, LynxWindow } from '@lynx-js/lynxtron';
import { openCookies } from '../../desktop/cookies.js';
import { serveNetwork } from '../../desktop/host-network.js';

const SERVER_FILE = fileURLToPath(new URL('../fixtures/huddle/dist/server.js', import.meta.url));

/** Huddle's bundle, built with its checks (`run.ts`). */
const BUNDLE = process.argv[process.argv.indexOf('--bundle') + 1];

/** The channels and messages a new server starts with (`server/services/chat.ts`). */
const GENERAL = {
  room: '#general',
  topic: 'Anything the whole team should see',
};

/** What each step must show. */
const EXPECTED = {
  start: {
    list: {
      summary: '3 channels · 4 messages',
      channels: [
        ['general', 'Kojo: Thanks, see you there.', '2'],
        ['design', 'Esi: New channel icons are in the shared folder.', '1'],
        ['launch', 'Yaw: Release notes draft is ready for a read.', '1'],
      ],
    },
    // The badge follows the name as it is typed.
    initials: 'D',
  },
  open: {
    ...GENERAL,
    messages: ['Ama: Morning all! Standup moved to 10.', 'Kojo: Thanks, see you there.'],
  },
  send: {
    ...GENERAL,
    messages: [
      'Ama: Morning all! Standup moved to 10.',
      'Kojo: Thanks, see you there.',
      'Desk: Hello from the desktop (mine)',
    ],
    draft: '',
  },
  // The second window has no name typed, so no message is its own.
  room: {
    ...GENERAL,
    messages: [
      'Ama: Morning all! Standup moved to 10.',
      'Kojo: Thanks, see you there.',
      'Desk: Hello from the desktop',
    ],
  },
  liveFirst: {
    ...GENERAL,
    messages: [
      'Ama: Morning all! Standup moved to 10.',
      'Kojo: Thanks, see you there.',
      'Desk: Hello from the desktop (mine)',
      'Browser: Seen it in the browser',
    ],
  },
  liveSecond: {
    ...GENERAL,
    messages: [
      'Ama: Morning all! Standup moved to 10.',
      'Kojo: Thanks, see you there.',
      'Desk: Hello from the desktop',
      'Browser: Seen it in the browser',
    ],
  },
  back: {
    summary: '3 channels · 6 messages',
    channels: [
      ['general', 'Browser: Seen it in the browser', '4'],
      ['design', 'Esi: New channel icons are in the shared folder.', '1'],
      ['launch', 'Yaw: Release notes draft is ready for a read.', '1'],
    ],
  },
};

app.whenReady().then(async () => {
  if (!existsSync(SERVER_FILE)) {
    fail('Huddle\'s server is not built. Run the smoke checks with `bun run smoke`, which builds it first.');
  }

  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = await startServer(port, origin);

  // How many times a page asked the host to leave the app: the system's back button on its first
  // page. The Android app closes; this host only counts.
  let leaves = 0;
  lynxBridge.on('leave', () => {
    leaves++;
  });

  const failures = [];
  const compare = (step, got, expected) => {
    if (!isDeepStrictEqual(got, expected)) {
      failures.push(`${step}: got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
    }
  };

  try {
    const first = await openWindow(origin, '/', '');
    compare('start', await first.check('start'), EXPECTED.start);
    compare('open', await first.check('open'), EXPECTED.open);
    compare('send', await first.check('send'), EXPECTED.send);

    const second = await openWindow(origin, '/channels/general');
    compare('room', await second.check('room'), EXPECTED.room);

    // Someone else posts: this script, as a browser's call to the server function does.
    const posted = await fetch(`${origin}/_fn/chat/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channelId: 'general', author: 'Browser', text: 'Seen it in the browser' }),
    });
    if (!posted.ok) {
      failures.push(`posting as a browser: the server answered ${posted.status}`);
    }

    compare('live (first window)', await first.check('live'), EXPECTED.liveFirst);
    compare('live (second window)', await second.check('live'), EXPECTED.liveSecond);
    compare('back', await first.check('back'), EXPECTED.back);

    // The back link leads to the page the channel was opened from, so it went back to it. The system's
    // back button does the same from a channel opened again. The second window has only its channel.
    compare('open again', await first.check('open'), EXPECTED.liveFirst);
    const onChannel = first.history();
    compare('system back (first window)', await first.check('list', { back: true }), EXPECTED.back);
    compare('leaves asked for, so far', leaves, 0);
    compare('system back (second window)', await second.check('live', { back: true }), EXPECTED.liveSecond);
    compare('leaves asked for, after the second window', leaves, 1);
    // Nothing is left behind the list: neither the link nor the button added a page.
    await first.check('list', { back: true });
    compare('leaves asked for, after the first window', leaves, 2);

    const again = await openWindow(origin, '/', onChannel);
    compare('started again on its pages', await again.check('live'), EXPECTED.liveSecond);
    compare('back, once started again', await again.check('list', { back: true }), EXPECTED.back);
    compare('leaves asked for, once started again', leaves, 2);

    const overSocket = { sockets: [`ws://127.0.0.1:${port}/_aw/live`], sentOnSocket: true, streamedLive: false };
    compare('live over a socket (first window)', first.liveTraffic(), overSocket);
    compare('live over a socket (second window)', second.liveTraffic(), overSocket);
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  } finally {
    server.kill();
  }

  if (failures.length > 0) {
    fail('The Huddle checks failed.', ...failures);
  }

  console.log('The Huddle checks passed.');
  app.quit();
});

/**
 * Open a windowless window of the app at `path`, on the server at `origin`. Returns a way to run
 * one of its checks and wait for the report. With `history`, the page opens on the pages it names, if
 * any, and reports those it goes through.
 */
function openWindow(origin, path, history) {
  const window = new LynxWindow({ width: 440, height: 760, show: false, windowless: true });
  window.once('--lynx-error', (...details) => {
    fail('Lynx failed to load Huddle.', ...details);
  });
  // A folder that is not there: these cookies are never written, as the server sets none.
  serveNetwork(window, openCookies(join(tmpdir(), 'auwla-huddle-no-cookies', 'cookies.json')));

  // What the page asks the host's network for, to tell which way its live data went.
  const traffic = { sockets: [], sentOnSocket: false, streamedLive: false };
  let pages;
  window.on('-lynx-message', (channel, message) => {
    if (channel === 'page-history') {
      pages = message.history;
    } else if (channel === 'socket-open') {
      traffic.sockets.push(message.url);
    } else if (channel === 'socket-send') {
      traffic.sentOnSocket = true;
    } else if (channel === 'network-request' && new URL(message.url).pathname === '/_aw/live') {
      traffic.streamedLive = true;
    }
  });

  const ready = new Promise((resolve) => {
    window.once('ready-to-show', resolve);
  });
  if (!window.loadFile(BUNDLE, { data: { network: 'host', sockets: 'host', server: origin, path, ...(history === undefined ? {} : { history }) } })) {
    fail('Lynx rejected the Huddle bundle.');
  }

  let requests = 0;
  return ready.then(() => ({
    /** The sockets the page opened, and whether it sent on one or asked for a streamed live response. */
    liveTraffic() {
      return { ...traffic, sockets: [...new Set(traffic.sockets)] };
    },
    /** The pages the person went through, as the page last reported them. */
    history() {
      return pages;
    },
    /**
     * Run the check `name` on the page, and wait for what it reports. `request` adds to the
     * request, such as `{ back: true }`: the system's back button, which the page handles first.
     */
    check(name, request = {}) {
      const report = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`The "${name}" check sent no report within 15 seconds.`));
        }, 15_000);
        lynxBridge.once('huddle-probe', (value) => {
          clearTimeout(timer);
          resolve(value);
        });
      });
      window.updateMetaData({ updateData: { ...request, check: name, request: ++requests } });
      return report;
    },
  }));
}

/**
 * Start Huddle's server on `port` with Bun, and wait until it answers. The server's own output
 * is passed on, so a failure to start shows why.
 */
async function startServer(port, origin) {
  const server = spawn('bun', [SERVER_FILE], {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  server.once('error', (error) => {
    fail(`Could not start Huddle's server with Bun: ${error.message}`);
  });

  const started = Date.now();
  while (Date.now() - started < 15_000) {
    try {
      const response = await fetch(`${origin}/_fn/chat/getChannels`);
      if (response.ok) {
        return server;
      }
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  server.kill();
  fail('Huddle\'s server did not answer within 15 seconds.');
}

/** A port nothing listens on, found by letting the system pick one. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function fail(...message) {
  console.error(message.join('\n'));
  app.exit(1);
}
