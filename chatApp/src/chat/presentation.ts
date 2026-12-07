import type { Message } from '../../shared/chat';

const date = new Intl.DateTimeFormat('en', { dateStyle: 'full', timeZone: 'UTC' });
const time = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
const GROUP_INTERVAL = 5 * 60 * 1_000;

export function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
}

export function messageTime(timestamp: number): string {
  return time.format(timestamp);
}

export function messageRows(messages: readonly Message[]) {
  return messages.map((message, index) => {
    const previous = messages[index - 1];
    const day = date.format(message.sentAt);
    const newDay = previous === undefined || day !== date.format(previous.sentAt);
    const grouped = previous !== undefined && !newDay && previous.authorId === message.authorId
      && previous.author === message.author && message.sentAt - previous.sentAt < GROUP_INTERVAL;

    return { message, day: newDay ? day : '', grouped };
  });
}

export function recentParticipants(messages: readonly Message[]) {
  const participants = new Map<string, string>();
  for (const message of messages) {
    participants.delete(message.authorId);
    participants.set(message.authorId, message.author);
  }

  return Array.from(participants, ([id, name]) => ({ id, name })).reverse().slice(0, 8);
}
