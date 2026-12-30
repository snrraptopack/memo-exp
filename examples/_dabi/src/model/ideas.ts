/** The things in the deck at first. */

export type Tone = 'sun' | 'tomato' | 'leaf' | 'sky' | 'blush';

export type Kind = 'sun' | 'pebble' | 'clover' | 'bloom' | 'arch';

export interface Idea {
  id: string;
  title: string;
  note: string;
  minutes: number;
  tone: Tone;
  kind: Kind;
}

export const TONES: readonly Tone[] = ['sun', 'tomato', 'leaf', 'sky', 'blush'];

/** Which character goes with a colour, for the ideas that people write themselves. */
export const KIND_OF_TONE: Record<Tone, Kind> = {
  sun: 'pebble',
  tomato: 'clover',
  leaf: 'arch',
  sky: 'sun',
  blush: 'bloom',
};

export const FIRST_IDEAS: readonly Idea[] = [
  { id: 'call', title: 'Call someone you miss', note: 'You need no reason.', minutes: 10, tone: 'sun', kind: 'pebble' },
  { id: 'sunrise', title: 'Watch the sun come up at Labadi', note: 'Bring a flask of tea.', minutes: 60, tone: 'sky', kind: 'sun' },
  { id: 'kitchen', title: 'Dance in the kitchen', note: 'One whole song.', minutes: 5, tone: 'sun', kind: 'bloom' },
  { id: 'jollof', title: 'Cook your mother’s jollof', note: 'Ask her first. Then ask again.', minutes: 90, tone: 'tomato', kind: 'clover' },
  { id: 'walk', title: 'Walk home a new way', note: 'Turn where you never turn.', minutes: 30, tone: 'leaf', kind: 'arch' },
  { id: 'letter', title: 'Write a letter by hand', note: 'Post it before you read it again.', minutes: 25, tone: 'blush', kind: 'bloom' },
  { id: 'squeak', title: 'Fix the thing that squeaks', note: 'You know which one.', minutes: 15, tone: 'sun', kind: 'clover' },
  { id: 'lunch', title: 'Eat lunch without your phone', note: 'Taste it.', minutes: 30, tone: 'sky', kind: 'pebble' },
  { id: 'highlife', title: 'Learn one highlife song', note: 'Humming counts.', minutes: 45, tone: 'sun', kind: 'sun' },
  { id: 'plant', title: 'Plant something small', note: 'A tomato in a tin will do.', minutes: 20, tone: 'leaf', kind: 'bloom' },
  { id: 'photo', title: 'Take one good photo', note: 'Only one. Wait for it.', minutes: 10, tone: 'blush', kind: 'pebble' },
  { id: 'pages', title: 'Read ten pages', note: 'Eleven, if it is good.', minutes: 20, tone: 'sun', kind: 'arch' },
  { id: 'sea', title: 'Swim in the sea', note: 'Go in past your knees.', minutes: 60, tone: 'sky', kind: 'clover' },
  { id: 'thanks', title: 'Say a proper thank you', note: 'Say what it was for.', minutes: 5, tone: 'tomato', kind: 'sun' },
];
