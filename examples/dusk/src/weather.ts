/** How a day felt, as weather. */

export type Mood = 1 | 2 | 3 | 4 | 5;

export interface Weather {
  readonly mood: Mood;
  /** The class its colors go by (`Orb.auwla`, `Sky.auwla`). */
  readonly look: string;
  readonly name: string;
  /** What the app says back when it is picked. */
  readonly answer: string;
}

/** From the hardest kind of day to the best. */
export const WEATHERS: readonly Weather[] = [
  { mood: 1, look: 'storm', name: 'Stormy', answer: 'That sounds heavy. It will pass over.' },
  { mood: 2, look: 'rain', name: 'Rainy', answer: 'A grey one. Be gentle with yourself.' },
  { mood: 3, look: 'cloud', name: 'Cloudy', answer: 'Neither here nor there. That counts too.' },
  { mood: 4, look: 'fair', name: 'Fair', answer: 'A good, warm day.' },
  { mood: 5, look: 'bright', name: 'Bright', answer: 'Not a cloud. Keep this one.' },
];

export function weatherOf(mood: Mood): Weather {
  return WEATHERS[mood - 1]!;
}

/** What can be part of a day. */
export const TAGS = ['Work', 'People', 'Family', 'Rest', 'Moving', 'Outside', 'Food', 'Learning'] as const;

/** Something to start from, for a day that gives no words by itself. */
export const PROMPTS = [
  'What made you smile today, even a little?',
  'What would you tell a friend about today?',
  'What took more out of you than it should have?',
  'Who was good to you today?',
  'What do you want to remember from today in a year?',
  'What did you do today that was only for you?',
  'What are you ready to put down?',
  'What surprised you?',
] as const;
