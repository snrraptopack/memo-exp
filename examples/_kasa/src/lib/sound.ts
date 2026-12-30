import { settings } from './settings';

// Short tones made with the Web Audio API, so the app ships no sound files.

let context: AudioContext | null = null;

function audio() {
  context ??= new AudioContext();
  if (context.state === 'suspended') void context.resume();
  return context;
}

function tone(frequency: number, start: number, length: number, volume = 0.08) {
  const ctx = audio();
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0, ctx.currentTime + start);
  gain.gain.linearRampToValueAtTime(volume, ctx.currentTime + start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + length);
  oscillator.connect(gain).connect(ctx.destination);
  oscillator.start(ctx.currentTime + start);
  oscillator.stop(ctx.currentTime + start + length + 0.05);
}

/**
 * Play once what caused the sound is on the screen. The browser takes a while to open the sound the first time (150 ms on a
 * laptop), and the message that was sent waited for it. A timer and no frame, since a page behind another draws none.
 */
function playSoon(play: () => void) {
  if (!settings.sounds) return;
  setTimeout(() => {
    try {
      play();
    } catch {
      // Audio can be blocked until the page is interacted with.
    }
  }, 30);
}

export function playIncoming() {
  playSoon(() => {
    tone(880, 0, 0.12);
    tone(1320, 0.1, 0.18);
  });
}

export function playSent() {
  playSoon(() => tone(660, 0, 0.08, 0.04));
}

/** Rings until the returned function is called. */
export function startRinging(outgoing: boolean) {
  let stopped = false;
  function ring() {
    if (stopped || !settings.sounds) return;
    try {
      if (outgoing) {
        tone(440, 0, 0.9, 0.05);
        tone(480, 0, 0.9, 0.05);
      } else {
        tone(784, 0, 0.18);
        tone(988, 0.2, 0.18);
        tone(784, 0.4, 0.18);
        tone(988, 0.6, 0.18);
      }
    } catch {
      // Ignore blocked audio.
    }
  }
  ring();
  const timer = setInterval(ring, outgoing ? 3000 : 2000);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
