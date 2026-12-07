import { cleanName, MAX_MESSAGE_LENGTH, MAX_NAME_LENGTH } from '../../shared/chat';

const NONCE = /^[0-9a-f-]{36}$/i;

export interface DraftMessage {
  authorId: string;
  author: string;
  text: string;
  nonce: string;
}

export function validateMessage(guestId: string, name: unknown, text: unknown, nonce: unknown) {
  const author = typeof name === 'string' ? cleanName(name) : '';
  const body = typeof text === 'string' ? text.trim() : '';

  if (author.length < 2 || author.length > MAX_NAME_LENGTH) {
    return { error: `Use a display name between 2 and ${MAX_NAME_LENGTH} characters.` } as const;
  }
  if (body.length === 0 || body.length > MAX_MESSAGE_LENGTH) {
    return { error: `Write a message between 1 and ${MAX_MESSAGE_LENGTH} characters.` } as const;
  }
  if (typeof nonce !== 'string' || !NONCE.test(nonce)) {
    return { error: 'This draft could not be sent. Edit the message and try again.' } as const;
  }

  return { draft: { authorId: guestId, author, text: body, nonce } satisfies DraftMessage } as const;
}
