export const MAX_MESSAGE_LENGTH = 1_000;
export const MAX_NAME_LENGTH = 28;

export const CHANNELS = [
  { id: 'lobby', title: 'Lobby', purpose: 'Say hello, introduce yourself, and see who’s around.', color: 'ember' },
  { id: 'build-log', title: 'Build log', purpose: 'Share what you’re building, from first sketch to finished work.', color: 'sage' },
  { id: 'feedback', title: 'Feedback', purpose: 'Compare notes on what feels good and what we should improve.', color: 'gold' },
] as const;

export type Channel = typeof CHANNELS[number];
export type ChannelId = Channel['id'];

export interface Message {
  id: number;
  authorId: string;
  author: string;
  text: string;
  sentAt: number;
}

export function channelFor(id: string): Channel | undefined {
  return CHANNELS.find((channel) => channel.id === id);
}

export function cleanName(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}
