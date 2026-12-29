/**
 * Somebody to write to while Kasa is checked on the iPhone (`_kasa.txt`): Ama has an account, waits for the first person who
 * makes one, writes to them, and waits for their answer. It talks to Kasa's server as another phone would, so this also
 * says what of the iPhone's arrived there.
 *
 *     node packages/universal/ios/steps/_kasa.friend.js http://127.0.0.1:5199
 */
import { randomUUID } from 'node:crypto';

const SERVER = process.argv[2];

/** How long the person on the iPhone may take, in seconds: Apple's test tool needs minutes to start on a new phone. */
const PATIENCE = 600;

let cookie = '';

/** Call one of Kasa's server functions, by its file and its name. */
async function call(name, values) {
  const response = await fetch(`${SERVER}/_fn/${name}`, {
    headers: { 'content-type': 'application/json', origin: SERVER, cookie },
    ...(values === undefined ? {} : { method: 'POST', body: JSON.stringify(values) }),
  });
  const [set] = response.headers.getSetCookie();
  if (set !== undefined) {
    cookie = set.split(';')[0];
  }
  const answer = await response.json();
  if (!response.ok) {
    throw new Error(`${name} answered ${response.status}: ${JSON.stringify(answer)}`);
  }
  return answer;
}

/** Ask once a second until `find` has something. */
async function waitFor(what, find) {
  for (let second = 0; second < PATIENCE; second += 1) {
    const found = await find();
    if (found !== undefined) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  console.error(`Ama waited ${PATIENCE} seconds for ${what}.`);
  process.exit(1);
}

// Another password each time: she never signs in again.
await call('auth/session/signUp', { handle: 'ama', password: randomUUID(), name: 'Ama Mensah' });
console.log('Ama has an account.');

const person = await waitFor('somebody else with an account', async () => (await call('app/people/getPeople'))[0]);
console.log(`${person.name} (@${person.handle}) made an account on the iPhone.`);

const { chatId } = await call('app/chats/openDirect', { userId: person.id });
await call('app/messages/sendMessage', { chatId, kind: 'text', text: 'Welcome to Kasa!', media: null, duration: 0, replyTo: null });

const answer = await waitFor('an answer', async () => {
  const chat = (await call('app/chats/getInbox')).find(({ id }) => id === chatId);
  return chat?.unread > 0 ? chat.lastMessage : undefined;
});
console.log(`${person.name} answered: ${answer.preview}`);
