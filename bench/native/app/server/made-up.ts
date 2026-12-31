import type { ChatRow, Message, Person, Post, Thread } from '../shared/types';

/** How many different pictures `pictures.ts` draws. */
export const PICTURES = 24;

const SAYS = [
  'Hey, are you home yet?',
  'Almost, ten more minutes',
  'Okay. Text me when you’re inside, please. It’s dark on your street and the light at the corner is still broken.',
  'I will',
  'Did you eat?',
  'Yes, we had jollof at Efua’s place and it was very good',
  'Nice!',
  'Are we still on for Saturday? I can pick you up at nine and we drive to Aburi together. If it rains we stay in town, and go to the new place next to the library instead.',
  'Sure',
  'Great, see you then 🎉',
  'https://example.com/a/long/address?with=parts',
];
const FIRST = ['Ama', 'Kofi', 'Efua', 'Yaw', 'Akua', 'Kwame', 'Esi', 'Kojo', 'Abena', 'Nii', 'Zainab', 'Tunde', 'Lerato', 'Omar', 'Priya', 'Mateo'];
const LAST = ['Mensah', 'Owusu', 'Boateng', 'Asante', 'Osei', 'Addo', 'Appiah', 'Darko', 'Bello', 'Dlamini', 'Haddad', 'Rao', 'Silva'];

/** The clock of the whole app, so that each run shows the same. */
const NOW = Date.UTC(2026, 11, 31, 18, 0);
const MINUTE = 60_000;

function picture(index: number): string {
  return `/pictures/${index % PICTURES}.png`;
}

function nameOf(index: number): string {
  return `${FIRST[index % FIRST.length]} ${LAST[(index * 7) % LAST.length]}`;
}

/** Every kind of message of a chat app, in the shares that a busy chat has. */
function mixed(message: Message, index: number): Message {
  switch (index % 12) {
    case 2:
      return { ...message, photo: { url: picture(index), width: 240, height: 180 }, text: '' };
    case 4:
      return { ...message, reply: { name: nameOf(index), text: SAYS[(index + 3) % SAYS.length]! } };
    case 6:
      return { ...message, voice: { seconds: 7 + (index % 50), bars: Array.from({ length: 28 }, (_, bar) => 0.2 + 0.8 * Math.abs(Math.sin(index + bar * 1.7))) } };
    case 8:
      return { ...message, photo: { url: picture(index), width: 240, height: 300 }, reactions: [{ sign: '❤️', count: 3 }, { sign: '😂', count: 1 }] };
    case 10:
      return { ...message, link: { title: 'Ten walks near Aburi', about: 'Shade, water on the way, and a view at the end of each.', site: 'example.com' } };
    default:
      return index % 7 === 0 ? { ...message, reactions: [{ sign: '👍', count: 2 }] } : message;
  }
}

/** Ids say what they are: `text-200`, `mixed-2000`. */
export function threadOf(id: string): Thread {
  const [kind, size] = id.split('-');
  const count = Number(size);
  const messages = Array.from({ length: count }, (_, index): Message => {
    const mine = index % 5 < 2;
    const message = { id: `${id}-${index}`, mine, name: mine ? 'Me' : nameOf(index % 3), text: SAYS[(index * 3) % SAYS.length]!, at: NOW - (count - index) * 7 * MINUTE };
    return kind === 'mixed' ? mixed(message, index) : message;
  });
  return { id, title: `${kind === 'mixed' ? 'Photos and all' : 'Only text'}, ${count}`, messages };
}

/** The chats that the runner opens come first, then what fills a long list. */
export const OPENED = ['text-0', 'text-20', 'mixed-20', 'text-200', 'mixed-200', 'mixed-2000'];

export function chatRows(): ChatRow[] {
  return Array.from({ length: 300 }, (_, index) => {
    const opened = OPENED[index];
    return {
      id: opened ?? `text-${20 + (index % 40)}`,
      title: opened ?? nameOf(index),
      last: SAYS[index % SAYS.length]!,
      at: NOW - index * 37 * MINUTE,
      unread: index % 4 === 1 ? index % 9 + 1 : 0,
      photo: picture(index),
    };
  });
}

export function posts(): Post[] {
  return Array.from({ length: 1000 }, (_, index) => ({
    id: `post-${index}`,
    name: nameOf(index),
    face: picture(index + 5),
    at: NOW - index * 11 * MINUTE,
    text: `${SAYS[(index * 5) % SAYS.length]} ${SAYS[(index * 2 + 1) % SAYS.length]}`,
    ...(index % 3 === 2 ? {} : { photo: picture(index) }),
    likes: (index * 13) % 400,
    answers: (index * 3) % 40,
  }));
}

export function people(): Person[] {
  return Array.from({ length: 5000 }, (_, index) => ({ id: `person-${index}`, name: nameOf(index), phone: `+233 24 ${String(1_000_000 + index * 37).slice(1)}`, letter: '' }))
    .sort((one, other) => (one.name < other.name ? -1 : one.name > other.name ? 1 : 0))
    .map((person, index, all) => ({ ...person, letter: all[index - 1]?.name[0] === person.name[0] ? '' : person.name[0]! }));
}
