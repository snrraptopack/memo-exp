import { error } from '@auwla/server';
import { z } from 'zod';
import { define } from '../../define';
import { announceChat } from '../../helpers/announce';
import { callView, type Kasa } from '../../store/kasa';
import { formatDuration, type CallRow } from '../../store/rows';
import { iceServersFor } from '../../helpers/turn';
import type { CallStatus } from '../../../shared/chat';

// Calls are WebRTC between two browsers. The server only passes the connection details along:
// the caller's offer and the callee's answer travel through the live `getCalls` read.

const MAX_SDP = 20_000;

/** Ends a call and writes its line into the chat history. */
async function finish(kasa: Kasa, call: CallRow, status: CallStatus) {
  if (!await kasa.finishCall(call.id, status)) {
    return false;
  }
  const kind = call.video === 1 ? 'video call' : 'voice call';
  const icon = call.video === 1 ? '📹' : '📞';
  const seconds = call.answered_at === null ? 0 : (Date.now() - call.answered_at) / 1000;
  const text = status === 'ended'
    ? `${icon} ${kind[0].toUpperCase()}${kind.slice(1)} · ${formatDuration(seconds)}`
    : status === 'declined'
      ? `${icon} Declined ${kind}`
      : `${icon} Missed ${kind}`;
  await kasa.addMessage({ chatId: call.chat_id, senderId: call.caller_id, kind: 'call', text, duration: seconds });
  define.invalidate(['calls', call.caller_id]);
  define.invalidate(['calls', call.callee_id]);
  await announceChat(kasa, call.chat_id);
  return true;
}

/** The person's current call, with the connection details meant for them, and their call log. */
export const getCalls = define.function({
  async get({ state, services }) {
    const me = state.session!.userId;
    for (const call of await services.kasa.overdueCalls()) {
      await finish(services.kasa, call, call.status === 'active' ? 'ended' : 'missed');
    }

    const live = (await services.kasa.liveCalls(me))[0];
    const history = await services.kasa.callHistory(me);
    let current = null;
    if (live !== undefined) {
      const userOf = await services.kasa.usersByIds([live.caller_id, live.callee_id]);
      current = {
        ...callView(live, me, userOf),
        // Each side receives only what it needs from the other.
        offer: live.callee_id === me ? live.offer : null,
        answer: live.caller_id === me ? live.answer : null,
      };
    }
    return { current, history };
  },

  live: ({ state }) => ['calls', state.session!.userId],
  // While a call rings, check every few seconds so an unanswered one becomes "missed"; while one
  // runs, check that its browsers are still there.
  refresh: (calls) => (calls.current?.status === 'ringing' ? '5s' : calls.current?.status === 'active' ? '15s' : false),
});

export const startCall = define.function({
  input: z.object({ chatId: z.string(), video: z.boolean(), offer: z.string().min(10).max(MAX_SDP) }),

  async post({ state, services }, { chatId, video, offer }) {
    const me = state.session!.userId;
    const chat = await services.kasa.chat(chatId);
    const members = await services.kasa.memberIds(chatId);
    if (chat === null || !members.includes(me)) {
      return error({ message: 'You’re not in this chat.' }, { status: 403 });
    }
    if (chat.kind !== 'direct') {
      return error({ message: 'Calls work in one-to-one chats for now.' }, { status: 422 });
    }
    const peer = members.find((id) => id !== me);
    if (peer === undefined) {
      return error({ message: 'There’s nobody to call in this chat.' }, { status: 422 });
    }

    for (const call of await services.kasa.overdueCalls()) {
      await finish(services.kasa, call, call.status === 'active' ? 'ended' : 'missed');
    }
    if ((await services.kasa.liveCalls(me)).length > 0) {
      return error({ message: 'You’re already in a call.' }, { status: 409 });
    }
    if ((await services.kasa.liveCalls(peer)).length > 0) {
      const them = await services.kasa.user(peer);
      return error({ message: `${them.name} is on another call.` }, { status: 409 });
    }

    const id = await services.kasa.createCall({ chatId, callerId: me, calleeId: peer, video, offer });
    define.invalidate(['calls', me]);
    define.invalidate(['calls', peer]);
    return { id };
  },
});

export const answerCall = define.function({
  async post({ state, services }, callId: string, answer: string) {
    const call = await services.kasa.call(callId);
    if (call === null || call.callee_id !== state.session!.userId) {
      return error({ message: 'This call isn’t for you.' }, { status: 403 });
    }
    if (typeof answer !== 'string' || answer.length < 10 || answer.length > MAX_SDP) {
      return error({ message: 'The call couldn’t connect.' }, { status: 422 });
    }
    if (!await services.kasa.answerCall(callId, answer)) {
      return error({ message: 'This call has already ended.' }, { status: 410 });
    }
    define.invalidate(['calls', call.caller_id]);
    define.invalidate(['calls', call.callee_id]);
    return { ok: true };
  },
});

/** Hangs up, cancels or declines, depending on who ends the call and whether it was answered. */
export const endCall = define.function({
  async post({ state, services }, callId: string) {
    const me = state.session!.userId;
    const call = await services.kasa.call(callId);
    if (call === null || (call.caller_id !== me && call.callee_id !== me)) {
      return error({ message: 'This call isn’t yours.' }, { status: 403 });
    }
    const status: CallStatus = call.status === 'active'
      ? 'ended'
      : call.caller_id === me ? 'cancelled' : 'declined';
    await finish(services.kasa, call, status);
    return { ok: true };
  },
});

/** Sent every few seconds by the browser in a call, so a call left by a closed tab ends. */
export const pingCall = define.function({
  async post({ state, services }, callId: string) {
    await services.kasa.pingCall(callId, state.session!.userId);
    return { ok: true };
  },
});

/**
 * The STUN and TURN servers a browser uses for a call, with short-lived relay credentials when
 * a TURN service is configured (server/helpers/turn.ts). A post, because each call gets its own.
 */
export const getIceServers = define.function({
  async post({ state }) {
    return iceServersFor(state.session!.userId);
  },
});
