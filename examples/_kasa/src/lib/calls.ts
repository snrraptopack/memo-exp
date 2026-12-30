import { answerCall, endCall, getIceServers, pingCall, startCall } from '#server-functions';
import { startRinging } from './sound';

// One call at a time, shared by the call screen and the buttons that start calls. Media flows
// browser to browser over WebRTC; the server only passes the offer and the answer along.

type Peer = { id: string; name: string; color: string; avatar: string | null };

export type Phase = 'idle' | 'preparing' | 'outgoing' | 'incoming' | 'connecting' | 'active' | 'ended';

export const call = {
  phase: 'idle' as Phase,
  id: null as string | null,
  video: false,
  peer: null as Peer | null,
  muted: false,
  cameraOff: false,
  speakerOff: false,
  local: null as MediaStream | null,
  remote: null as MediaStream | null,
  connectedAt: 0,
  notice: '',
};

const FALLBACK_ICE: RTCIceServer[] = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
];

/** How long a call may sit in "Connecting…" before it gives up. */
const CONNECT_TIMEOUT_MS = 30_000;
/** How long a dropped connection may try to come back before the call ends. */
const RECONNECT_GRACE_MS = 12_000;

let iceServers = FALLBACK_ICE;
/** Whether a TURN relay is configured, so calls can cross networks that block direct paths. */
let relayAvailable = false;
let connectTimer: ReturnType<typeof setTimeout> | undefined;
let dropTimer: ReturnType<typeof setTimeout> | undefined;

/** Fresh STUN/TURN servers for this call, from the server (server/helpers/turn.ts). */
async function loadIceServers() {
  try {
    const result = await getIceServers();
    iceServers = result.servers;
    relayAvailable = result.relay;
  } catch {
    iceServers = FALLBACK_ICE;
    relayAvailable = false;
  }
}

function noPathMessage() {
  if (relayAvailable) return 'The call couldn’t connect. Check both internet connections and try again.';
  console.warn('[kasa] No direct path between the two devices and no TURN relay is configured. See “Calls” in the README.');
  return 'The call couldn’t get through between your two networks. Try again on the same Wi‑Fi.';
}

/** Ends the call with a reason both screens can show. */
function fail(message: string) {
  const id = call.id;
  finishWith(message);
  if (id !== null) void endCall(id).catch(() => {});
}

/** Gives up if "Connecting…" never turns into a connected call. */
function watchConnecting() {
  clearTimeout(connectTimer);
  connectTimer = setTimeout(() => {
    if (call.phase === 'connecting') fail(noPathMessage());
  }, CONNECT_TIMEOUT_MS);
}

let connection: RTCPeerConnection | null = null;
let pinger: ReturnType<typeof setInterval> | undefined;

/** While this tab is in a call, tell the server every 10 seconds. */
function keepAlive() {
  clearInterval(pinger);
  pinger = setInterval(() => {
    if (call.id !== null) void pingCall(call.id).catch(() => {});
  }, 10_000);
}
let stopRinging: (() => void) | null = null;
let answered = false;

function ring(outgoing: boolean) {
  stopRinging?.();
  stopRinging = startRinging(outgoing);
}

function silence() {
  stopRinging?.();
  stopRinging = null;
}

/** Waits until the browser has gathered its network candidates, so one offer carries them all. */
function gathered(pc: RTCPeerConnection) {
  return new Promise<void>((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    // Relay candidates take longer to gather than local ones.
    const timer = setTimeout(resolve, relayAvailable ? 8000 : 4000);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

async function openMedia(video: boolean) {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: video ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } : false,
    });
  } catch (failure) {
    if (video) {
      // No camera, or it was refused: fall back to a voice call.
      try {
        call.notice = 'Camera unavailable — continuing with voice only.';
        return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      } catch {
        // Fall through to the error below.
      }
    }
    throw new Error(failure instanceof Error && failure.name === 'NotAllowedError'
      ? 'Allow microphone access to make calls.'
      : 'No microphone was found.');
  }
}

function createConnection(stream: MediaStream) {
  const pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 2 });
  for (const track of stream.getTracks()) pc.addTrack(track, stream);
  const remote = new MediaStream();
  call.remote = remote;
  pc.addEventListener('track', (event) => {
    for (const track of event.streams[0]?.getTracks() ?? [event.track]) {
      if (!remote.getTracks().includes(track)) remote.addTrack(track);
    }
    // Replace the object so everything showing the stream sees the new tracks.
    call.remote = new MediaStream(remote.getTracks());
  });
  pc.addEventListener('connectionstatechange', () => {
    if (pc !== connection) return;
    if (pc.connectionState === 'connected') {
      clearTimeout(connectTimer);
      clearTimeout(dropTimer);
      call.phase = 'active';
      call.connectedAt ||= Date.now();
      if (call.notice === 'Reconnecting…') call.notice = '';
    } else if (pc.connectionState === 'disconnected') {
      // Networks hiccup (switching Wi-Fi, a tunnel); give the connection time to come back.
      call.notice = 'Reconnecting…';
      clearTimeout(dropTimer);
      dropTimer = setTimeout(() => {
        if (pc === connection && pc.connectionState !== 'connected') fail('The connection was lost.');
      }, RECONNECT_GRACE_MS);
    } else if (pc.connectionState === 'failed') {
      fail(call.connectedAt === 0 ? noPathMessage() : 'The connection was lost.');
    }
  });
  connection = pc;
  return pc;
}

function release() {
  silence();
  clearInterval(pinger);
  clearTimeout(connectTimer);
  clearTimeout(dropTimer);
  connection?.close();
  connection = null;
  for (const track of call.local?.getTracks() ?? []) track.stop();
  call.local = null;
  call.remote = null;
  answered = false;
}

function reset() {
  release();
  call.phase = 'idle';
  call.id = null;
  call.peer = null;
  call.muted = false;
  call.cameraOff = false;
  call.speakerOff = false;
  call.connectedAt = 0;
}

/** Shows "Call ended" for a moment, then closes the call screen. */
function finishWith(message: string) {
  release();
  call.phase = 'ended';
  call.notice = message;
  // Longer explanations stay up long enough to read.
  setTimeout(() => {
    if (call.phase === 'ended') reset();
  }, message.length > 40 ? 6000 : 1600);
}

export async function placeCall(chatId: string, peer: Peer, video: boolean) {
  if (call.phase !== 'idle' && call.phase !== 'ended') return;
  reset();
  call.phase = 'preparing';
  call.peer = peer;
  call.video = video;
  call.notice = '';
  try {
    const stream = await openMedia(video);
    if (call.phase !== 'preparing') {
      // Hung up while the browser asked for the microphone.
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    call.local = stream;
    call.video = stream.getVideoTracks().length > 0;
    await loadIceServers();
    const pc = createConnection(stream);
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    if (call.phase !== 'preparing') return;
    const { id } = await startCall({ chatId, video: call.video, offer: JSON.stringify(pc.localDescription) });
    call.id = id;
    call.phase = 'outgoing';
    ring(true);
    keepAlive();
  } catch (failure) {
    finishWith(failure instanceof Error ? failure.message : 'The call couldn’t start.');
  }
}

export async function acceptCall() {
  const offer = pendingOffer;
  if (call.phase !== 'incoming' || call.id === null || offer === null) return;
  silence();
  call.phase = 'connecting';
  try {
    const stream = await openMedia(call.video);
    call.local = stream;
    await loadIceServers();
    const pc = createConnection(stream);
    watchConnecting();
    await pc.setRemoteDescription(JSON.parse(offer));
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    await answerCall(call.id, JSON.stringify(pc.localDescription));
    keepAlive();
  } catch (failure) {
    const message = failure instanceof Error ? failure.message : 'The call couldn’t connect.';
    if (call.id !== null) await endCall(call.id).catch(() => {});
    finishWith(message);
  }
}

export async function hangUp() {
  const id = call.id;
  const wasRinging = call.phase === 'incoming' || call.phase === 'outgoing' || call.phase === 'preparing';
  finishWith(call.phase === 'incoming' ? 'Call declined' : wasRinging ? 'Call cancelled' : 'Call ended');
  if (id !== null) await endCall(id).catch(() => {});
}

export function toggleMute() {
  call.muted = !call.muted;
  for (const track of call.local?.getAudioTracks() ?? []) track.enabled = !call.muted;
}

export function toggleCamera() {
  call.cameraOff = !call.cameraOff;
  for (const track of call.local?.getVideoTracks() ?? []) track.enabled = !call.cameraOff;
}

let pendingOffer: string | null = null;

type ServerCall = {
  id: string;
  chatId: string;
  video: boolean;
  status: string;
  outgoing: boolean;
  peer: Peer;
  offer: string | null;
  answer: string | null;
} | null;

/** Follows the server's view of the current call: an incoming ring, an answer, or a hang-up. */
export function followServer(current: ServerCall) {
  if (current === null) {
    // The other side ended it, or it timed out.
    if (call.phase === 'outgoing' || call.phase === 'incoming' || call.phase === 'connecting' || call.phase === 'active') {
      // Ended while still connecting means the other side gave up on the connection.
      finishWith(call.phase === 'incoming' ? 'Missed call'
        : call.phase === 'outgoing' ? 'No answer'
        : call.phase === 'connecting' ? noPathMessage()
        : 'Call ended');
    }
    return;
  }

  if (!current.outgoing && current.status === 'ringing' && (call.phase === 'idle' || call.phase === 'ended')) {
    reset();
    call.phase = 'incoming';
    call.id = current.id;
    call.peer = current.peer;
    call.video = current.video;
    call.notice = '';
    pendingOffer = current.offer;
    ring(false);
    return;
  }

  if (current.outgoing && current.id === call.id && current.answer !== null && !answered && connection !== null) {
    answered = true;
    silence();
    call.phase = 'connecting';
    watchConnecting();
    void connection.setRemoteDescription(JSON.parse(current.answer)).catch(() => {
      void hangUp();
    });
  }
}
