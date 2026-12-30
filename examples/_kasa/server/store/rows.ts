import type { CallStatus, MessageKind } from '../../shared/chat';

// Rows as D1 returns them, and the shapes the browser receives. Views are made for one viewer,
// so nothing private (password hashes, other people's settings) leaves the server.

export type UserRow = {
  id: string;
  handle: string;
  name: string;
  about: string;
  color: string;
  avatar: string | null;
  password_hash: string;
  salt: string;
  created_at: number;
  last_seen: number;
};

export type ChatRow = {
  id: string;
  kind: 'direct' | 'group';
  pair: string | null;
  name: string;
  color: string;
  avatar: string | null;
  description: string;
  created_by: string;
  created_at: number;
  last_activity: number;
};

export type MemberRow = {
  chat_id: string;
  user_id: string;
  role: 'admin' | 'member';
  joined_at: number;
  read_at: number;
  cleared_at: number;
  pinned: number;
  muted: number;
};

export type MessageRow = {
  id: string;
  chat_id: string;
  sender_id: string;
  kind: MessageKind;
  text: string;
  media: string | null;
  duration: number;
  reply_to: string | null;
  forwarded: number;
  reactions: string;
  starred_by: string;
  created_at: number;
  edited_at: number | null;
  deleted: number;
  /** JSON: a story replied to (`story`) or a game (`game`). */
  meta: string | null;
};

export type GameRow = {
  id: string;
  chat_id: string;
  kind: string;
  status: 'invited' | 'active' | 'finished' | 'declined' | 'cancelled';
  created_by: string;
  players: string;
  state: string;
  winner: string | null;
  version: number;
  /** The rematch someone asked for after this game, once there is one. */
  rematch_id: string | null;
  created_at: number;
  updated_at: number;
};

/** What a message carries besides its text. */
export type MessageMeta = {
  story?: { id: string; ownerId: string; kind: 'text' | 'image'; text: string; background: string; media: string | null };
  game?: string;
};

export function parseMeta(json: string | null): MessageMeta {
  if (json === null) return {};
  try {
    const value = JSON.parse(json);
    return typeof value === 'object' && value !== null ? value as MessageMeta : {};
  } catch {
    return {};
  }
}

export type StoryRow = {
  id: string;
  user_id: string;
  kind: 'text' | 'image';
  text: string;
  background: string;
  media: string | null;
  created_at: number;
};

export type CallRow = {
  id: string;
  chat_id: string;
  caller_id: string;
  callee_id: string;
  video: number;
  status: CallStatus;
  offer: string | null;
  answer: string | null;
  created_at: number;
  answered_at: number | null;
  ended_at: number | null;
};

export function mediaUrl(key: string | null) {
  return key === null ? null : `/media/${key}`;
}

export function publicUser(user: UserRow) {
  return {
    id: user.id,
    handle: user.handle,
    name: user.name,
    about: user.about,
    color: user.color,
    avatar: mediaUrl(user.avatar),
    lastSeen: user.last_seen,
  };
}

export type PublicUser = ReturnType<typeof publicUser>;

export function missingUser(id: string): PublicUser {
  return { id, handle: 'deleted', name: 'Deleted account', about: '', color: '#94a3b8', avatar: null, lastSeen: 0 };
}

export function formatDuration(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** One line describing a message, for chat lists and reply quotes. */
export function previewOf(message: MessageRow) {
  if (message.deleted) return 'This message was deleted';
  switch (message.kind) {
    case 'image':
      return message.text === '' ? '📷 Photo' : `📷 ${message.text}`;
    case 'voice':
      return `🎤 Voice message (${formatDuration(message.duration)})`;
    case 'sticker':
      return `${message.text} Sticker`;
    case 'game':
      return `🎮 ${message.text}`;
    default:
      return message.text;
  }
}

export function parseList(json: string): string[] {
  try {
    const value = JSON.parse(json);
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function parseReactions(json: string): Record<string, string[]> {
  try {
    const value = JSON.parse(json);
    return typeof value === 'object' && value !== null ? value as Record<string, string[]> : {};
  } catch {
    return {};
  }
}
