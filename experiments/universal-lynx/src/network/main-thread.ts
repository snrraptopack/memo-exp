/**
 * The main thread's end of the network: `fetch`'s requests go to the background thread as
 * messages, and the parts of each response come back the same way (`messages.ts`).
 */
import { onMessage, sendMessage } from '@lynx-js/lynx-runtime/mts';
import {
  NETWORK_ABORT,
  NETWORK_REQUEST,
  NETWORK_RESPONSE,
  type NetworkAbort,
  type NetworkChannel,
  type NetworkRequest,
  type NetworkResponsePart,
} from './messages';

/** The channel to the background thread, for `createFetch`. */
export function backgroundChannel(): NetworkChannel {
  return {
    send(request) {
      sendMessage<NetworkRequest>(NETWORK_REQUEST, request);
    },
    abort(id) {
      sendMessage<NetworkAbort>(NETWORK_ABORT, { id });
    },
    onResponse(receive) {
      return onMessage<NetworkResponsePart>(NETWORK_RESPONSE, receive);
    },
  };
}
