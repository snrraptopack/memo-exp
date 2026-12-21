/** Room codes: short enough to say out loud, long enough not to be guessed by chance. */

const FIRST_WORDS = [
  'amber', 'brave', 'calm', 'clever', 'cosmic', 'crimson', 'dusty', 'fuzzy', 'gentle', 'golden',
  'happy', 'hidden', 'jolly', 'lucky', 'mellow', 'mighty', 'misty', 'noble', 'quiet', 'rapid',
  'rusty', 'silver', 'sleepy', 'snowy', 'sunny', 'swift', 'tidy', 'velvet', 'wild', 'witty',
];

const SECOND_WORDS = [
  'badger', 'beacon', 'canyon', 'comet', 'cobra', 'dolphin', 'eagle', 'falcon', 'forest', 'gecko',
  'harbor', 'heron', 'island', 'jaguar', 'koala', 'lagoon', 'lantern', 'mango', 'meadow', 'otter',
  'panda', 'parrot', 'pepper', 'planet', 'rocket', 'saturn', 'tiger', 'tulip', 'walrus', 'zebra',
];

/** A new code, such as `amber-otter-4821`. */
export function newCode(): string {
  const [first, second, number] = crypto.getRandomValues(new Uint32Array(3));
  return [
    FIRST_WORDS[first! % FIRST_WORDS.length],
    SECOND_WORDS[second! % SECOND_WORDS.length],
    String(number! % 10_000).padStart(4, '0'),
  ].join('-');
}

/** A code as a person types it: with spaces for its dashes, or capital letters. */
export function readCode(typed: string): string | undefined {
  const code = typed.trim().toLowerCase().replace(/[\s-]+/g, '-');
  return /^[a-z]+-[a-z]+-\d{4}$/.test(code) ? code : undefined;
}
