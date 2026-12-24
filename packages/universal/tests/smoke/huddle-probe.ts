/**
 * Huddle's smoke checks, run on the Lynx main thread (`huddle-smoke.js`).
 *
 * Huddle reads its channels and messages from its server, so each check waits for what it
 * expects to show, rather than reading the app at once. As in the other checks, a windowless host
 * delivers no input: a check delivers each tap and keystroke to its element the way Lynx would
 * (`NativeNode.dispatchNative`). A tap on a channel is a tap on an `<a route-to>`, which the page
 * follows with its router.
 */
import { inputText } from '../../elements/form/text-field';
import type { NativeNode } from '../../lynx/tree/native-tree';
import type { Check } from '../../lynx/page';
import { labelOf, oneWithClass, waitFor, withClass } from './probe-tree';

/** The channel list as it shows: each channel's name, preview and count, and the summary. */
function channelList(root: NativeNode) {
  const channels = withClass(root, 'channel');
  if (channels.length === 0) {
    return undefined;
  }

  return {
    summary: labelOf(oneWithClass(root, 'summary')),
    channels: channels.map((channel) => [
      labelOf(oneWithClass(channel, 'channel-name')),
      labelOf(oneWithClass(channel, 'channel-preview')),
      labelOf(oneWithClass(channel, 'count-label')),
    ]),
  };
}

/** A channel page as it shows: its name and topic, and each message as "author: text". */
function channelPage(root: NativeNode) {
  const room = withClass(root, 'room');
  if (room.length === 0 || withClass(root, 'quiet').length === 0 && withClass(root, 'message').length === 0) {
    return undefined;
  }

  return {
    room: labelOf(room[0]!),
    topic: labelOf(oneWithClass(root, 'topic')),
    messages: withClass(root, 'message').map((message) => {
      const mine = message.className.split(' ').includes('mine') ? ' (mine)' : '';
      return `${labelOf(oneWithClass(message, 'author'))}: ${labelOf(oneWithClass(message, 'text'))}${mine}`;
    }),
  };
}

/** A channel page once it shows `count` messages. */
function channelWith(root: NativeNode, count: number) {
  return waitFor(`${count} messages`, () => {
    const page = channelPage(root);
    return page !== undefined && page.messages.length === count ? page : undefined;
  });
}

export const huddleChecks: Readonly<Record<string, Check>> = {
  /** The channel list arrives from the server; then the name this device posts as is typed. */
  async start(root) {
    const list = await waitFor('the channel list', () => channelList(root));
    oneWithClass(root, 'identity-input').dispatchNative('changetext', { detail: { value: 'Desk' } });
    // The badge shows the typed name's initials.
    return { list, initials: labelOf(oneWithClass(root, 'badge-letters')) };
  },

  /** Tap the first channel: the router shows its page, which loads its messages. */
  async open(root) {
    const general = withClass(root, 'channel')[0]!;
    general.dispatchNative('click', {});
    return waitFor('the channel page', () => channelPage(root));
  },

  /** Write a message and press Enter: it shows once the server has it, and the field empties. */
  async send(root) {
    const before = channelPage(root)!.messages.length;
    const input = oneWithClass(root, 'input');
    input.dispatchNative('changetext', { detail: { value: 'Hello from the desktop' } });
    input.dispatchNative('submit');

    // The message can show before the send finishes: the server's live update reaches the page
    // over its socket before the reply to `sendMessage` does, and the page empties the field only
    // on that reply. So this waits for both.
    const page = await waitFor('the sent message, and the field emptied', () => {
      const shown = channelPage(root);
      return shown !== undefined && shown.messages.length === before + 1 && inputText(input.element!) === '' ? shown : undefined;
    });
    return { ...page, draft: inputText(input.element!) };
  },

  /** The page a second window opens at (`/channels/general`), once its messages arrive. */
  async room(root) {
    return waitFor('the channel page', () => channelPage(root));
  },

  /** The channel page once another screen's message has reached it, live: one more message. */
  async live(root) {
    return channelWith(root, 4);
  },

  /** The channel list as it shows once the system's back button has been pressed. */
  async list(root) {
    return waitFor('the channel list', () => channelList(root));
  },

  /** Tap the back link: the list shows again, with the newest message as the channel's preview. */
  async back(root) {
    oneWithClass(root, 'back').dispatchNative('click', {});
    return waitFor('the channel list', () => channelList(root));
  },
};

/** The checks Huddle's smoke test asks each window's page to run (`huddle-smoke.js`). */
export const checks = huddleChecks;
