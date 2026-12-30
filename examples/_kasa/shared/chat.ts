// Values both the server and the browser use. Types of server results come from the server
// functions themselves, so only shared constants and small helpers live here.

export const MAX_MESSAGE_LENGTH = 4000;
export const MAX_NAME_LENGTH = 40;
export const MAX_ABOUT_LENGTH = 140;
export const MAX_GROUP_MEMBERS = 64;
export const STORY_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** The quick reactions shown on a message. */
export const REACTIONS = ['❤️', '😂', '👍', '😮', '😢', '🙏'] as const;

/** Big stickers sent as their own message. */
export const STICKERS = [
  '🥳', '😎', '🤩', '😍', '🥺', '😭', '🤣', '😤', '🙌', '👏', '🔥', '💯',
  '🎉', '❤️‍🔥', '🫶', '🤝', '☕', '🍕', '⚽', '🎶', '🌍', '🚀', '🌞', '🌙',
] as const;

/** Colours a person or a group can pick for their avatar. */
export const AVATAR_COLORS = [
  '#ff6b4a', '#f59e0b', '#16a34a', '#0ea5e9', '#6366f1', '#a855f7', '#ec4899', '#14b8a6',
] as const;

/** A colour for a new person or chat. */
export function randomAvatarColor() {
  return AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
}

/** Backgrounds for text stories. */
export const STORY_BACKGROUNDS = [
  'linear-gradient(135deg, #ff6b4a, #ff2d7a)',
  'linear-gradient(135deg, #6366f1, #0ea5e9)',
  'linear-gradient(135deg, #16a34a, #84cc16)',
  'linear-gradient(135deg, #0f172a, #334155)',
  'linear-gradient(135deg, #f59e0b, #ef4444)',
  'linear-gradient(135deg, #a855f7, #ec4899)',
] as const;

export type MessageKind = 'text' | 'image' | 'voice' | 'sticker' | 'system' | 'call' | 'game';
export type CallStatus = 'ringing' | 'active' | 'ended' | 'missed' | 'declined' | 'cancelled';

/** Turns runs of spaces into one and trims the ends. */
export function cleanLine(text: string) {
  return text.replace(/\s+/g, ' ').trim();
}

/** A handle is 3 to 20 lowercase letters, digits or underscores. */
export function cleanHandle(text: string) {
  return text.trim().toLowerCase().replace(/^@/, '');
}

export const HANDLE_PATTERN = /^[a-z0-9_]{3,20}$/;
