/** The outlines of the characters, in a square of 100 by 100. */
import type { Kind, Tone } from '../model/ideas';

/** Round about the middle, with `petals` waves that go `depth` in and out. */
function wavy(petals: number, depth: number, turn = 0): string {
  const points: string[] = [];
  for (let step = 0; step < 120; step++) {
    const angle = (step / 120) * Math.PI * 2;
    const radius = 48 - depth + depth * Math.cos(petals * (angle + turn));
    points.push(`${(50 + radius * Math.cos(angle)).toFixed(1)} ${(50 + radius * Math.sin(angle)).toFixed(1)}`);
  }
  return `M${points.join('L')}Z`;
}

export const BODIES: Record<Kind, string> = {
  sun: wavy(12, 4),
  bloom: wavy(6, 7),
  clover: wavy(4, 9, Math.PI / 4),
  pebble: wavy(3, 5, 0.4),
  arch: 'M6 98V48a44 44 0 0 1 88 0v50Z',
};

/** The colour of a character on a card of this tone. */
export const BODY_COLOURS: Record<Tone, string> = {
  sun: '#ff5c39',
  tomato: '#ffd21e',
  leaf: '#ffc4d6',
  sky: '#2446d8',
  blush: '#d91f55',
};

export type Mood = 'calm' | 'happy' | 'sad';

export const MOUTHS: Record<Mood, string> = {
  calm: 'M42 66H58',
  happy: 'M37 62Q50 80 63 62',
  sad: 'M40 70Q50 58 60 70',
};
