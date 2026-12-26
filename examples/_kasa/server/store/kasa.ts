import { STORY_LIFETIME_MS, randomAvatarColor, type CallStatus, type MessageKind } from '../../shared/chat';
import { SCHEMA, UPGRADES } from './schema';
import { gameSummary, type GameSummary } from '../games/view';
import {
  mediaUrl,
  missingUser,
  parseList,
  parseMeta,
  parseReactions,
  previewOf,
  publicUser,
  type CallRow,
  type ChatRow,
  type GameRow,
  type MemberRow,
  type MessageMeta,
  type MessageRow,
  type PublicUser,
  type StoryRow,
  type UserRow,
} from './rows';

/** How long a call may ring before it counts as missed. */
export const RING_TIMEOUT_MS = 45_000;
/** A running call whose browsers stop checking in for this long has ended (a closed tab, a crash). */
export const CALL_SILENCE_MS = 35_000;
/** How many messages a chat sends at first. Older ones load on request. */
export const PAGE_SIZE = 120;
/** Someone whose presence socket pinged within this window counts as online. */
export const ONLINE_WINDOW_MS = 75_000;

export function newId() {
  return crypto.randomUUID().replaceAll('-', '').slice(0, 20);
}

/** Binds a list for `IN (SELECT value FROM json_each(?))`, which takes any number of values. */
function list(values: Iterable<string>) {
  return JSON.stringify([...new Set(values)]);
}

/**
 * Kasa's data: people, chats, messages, stories and calls in D1, and uploaded files in R2.
 * Every method shapes its result for one viewer.
 */
export class Kasa {
  private schema: Promise<void> | null = null;

  constructor(private readonly db: D1Database, private readonly files: R2Bucket) {}

  /** Creates the tables the first time this isolate touches the database. */
  private ready() {
    this.schema ??= this.db.batch(SCHEMA.map((sql) => this.db.prepare(sql)))
      .then(async () => {
        for (const sql of UPGRADES) {
          await this.db.prepare(sql).run().catch(() => undefined);
        }
      })
      .catch((failure) => {
        this.schema = null;
        throw failure;
      });
    return this.schema;
  }

  private async all<T>(sql: string, ...values: unknown[]) {
    await this.ready();
    return (await this.db.prepare(sql).bind(...values).all<T>()).results;
  }

  private async first<T>(sql: string, ...values: unknown[]) {
    await this.ready();
    return await this.db.prepare(sql).bind(...values).first<T>();
  }

  private async run(sql: string, ...values: unknown[]) {
    await this.ready();
    return await this.db.prepare(sql).bind(...values).run();
  }

  private async batch(statements: [string, ...unknown[]][]) {
    await this.ready();
    return await this.db.batch(statements.map(([sql, ...values]) => this.db.prepare(sql).bind(...values)));
  }

  // People

  async createUser(fields: { handle: string; name: string; passwordHash: string; salt: string }) {
    const now = Date.now();
    const user: UserRow = {
      id: newId(),
      handle: fields.handle,
      name: fields.name,
      about: 'Hey there! I am using Kasa.',
      color: randomAvatarColor(),
      avatar: null,
      password_hash: fields.passwordHash,
      salt: fields.salt,
      created_at: now,
      last_seen: now,
    };
    await this.run(
      `INSERT INTO users (id, handle, name, about, color, avatar, password_hash, salt, created_at, last_seen)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      user.id, user.handle, user.name, user.about, user.color, user.avatar, user.password_hash, user.salt,
      user.created_at, user.last_seen,
    );
    return user;
  }

  userByHandle(handle: string) {
    return this.first<UserRow>('SELECT * FROM users WHERE handle = ?', handle);
  }

  userRow(id: string) {
    return this.first<UserRow>('SELECT * FROM users WHERE id = ?', id);
  }

  async user(id: string) {
    const row = await this.userRow(id);
    return row === null ? missingUser(id) : publicUser(row);
  }

  async usersByIds(ids: Iterable<string>) {
    const rows = await this.all<UserRow>('SELECT * FROM users WHERE id IN (SELECT value FROM json_each(?))', list(ids));
    const found = new Map<string, PublicUser>();
    for (const row of rows) found.set(row.id, publicUser(row));
    return (id: string) => found.get(id) ?? missingUser(id);
  }

  async people(viewerId: string) {
    const rows = await this.all<UserRow>('SELECT * FROM users ORDER BY name COLLATE NOCASE');
    return rows.filter((row) => row.id !== viewerId).map(publicUser);
  }

  async onlineIds() {
    const rows = await this.all<{ id: string }>('SELECT id FROM users WHERE last_seen > ?', Date.now() - ONLINE_WINDOW_MS);
    return rows.map((row) => row.id);
  }

  async updateProfile(id: string, fields: { name: string; about: string; color: string }) {
    await this.run('UPDATE users SET name = ?, about = ?, color = ? WHERE id = ?', fields.name, fields.about, fields.color, id);
  }

  async setAvatar(id: string, key: string | null) {
    await this.run('UPDATE users SET avatar = ? WHERE id = ?', key, id);
  }

  async touch(id: string) {
    await this.run('UPDATE users SET last_seen = ? WHERE id = ?', Date.now(), id);
  }

  // Sessions

  async createSession(userId: string) {
    const id = `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll('-', '');
    await this.run('INSERT INTO sessions (id, user_id, created_at) VALUES (?, ?, ?)', id, userId, Date.now());
    return id;
  }

  async sessionUserId(id: string) {
    const row = await this.first<{ user_id: string }>(
      'SELECT s.user_id FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?',
      id,
    );
    return row?.user_id ?? null;
  }

  async deleteSession(id: string) {
    await this.run('DELETE FROM sessions WHERE id = ?', id);
  }

  // Chats

  membership(chatId: string, userId: string) {
    return this.first<MemberRow>('SELECT * FROM members WHERE chat_id = ? AND user_id = ?', chatId, userId);
  }

  members(chatId: string) {
    return this.all<MemberRow>('SELECT * FROM members WHERE chat_id = ? ORDER BY joined_at', chatId);
  }

  async memberIds(chatId: string) {
    return (await this.members(chatId)).map((member) => member.user_id);
  }

  chat(chatId: string) {
    return this.first<ChatRow>('SELECT * FROM chats WHERE id = ?', chatId);
  }

  /** The direct chat between two people, created the first time either opens it. */
  async openDirect(viewerId: string, otherId: string) {
    const pair = [viewerId, otherId].sort().join(':');
    const existing = await this.first<{ id: string }>('SELECT id FROM chats WHERE pair = ?', pair);
    if (existing !== null) {
      return existing.id;
    }

    const id = newId();
    const now = Date.now();
    const statements: [string, ...unknown[]][] = [
      [`INSERT OR IGNORE INTO chats (id, kind, pair, color, created_by, created_at, last_activity)
        VALUES (?, 'direct', ?, ?, ?, ?, ?)`, id, pair, randomAvatarColor(), viewerId, now, now],
    ];
    for (const userId of new Set([viewerId, otherId])) {
      statements.push([
        `INSERT OR IGNORE INTO members (chat_id, user_id, role, joined_at)
         SELECT id, ?, 'member', ? FROM chats WHERE pair = ?`, userId, now, pair,
      ]);
    }
    await this.batch(statements);
    // Two people opening the chat at once both land on the row that won.
    return (await this.first<{ id: string }>('SELECT id FROM chats WHERE pair = ?', pair))!.id;
  }

  async createGroup(creatorId: string, fields: { name: string; description: string; color: string; members: string[] }) {
    const id = newId();
    const now = Date.now();
    const memberIds = [...new Set([creatorId, ...fields.members])];
    const statements: [string, ...unknown[]][] = [
      [`INSERT INTO chats (id, kind, name, color, description, created_by, created_at, last_activity)
        VALUES (?, 'group', ?, ?, ?, ?, ?, ?)`, id, fields.name, fields.color, fields.description, creatorId, now, now],
    ];
    for (const userId of memberIds) {
      statements.push([
        'INSERT INTO members (chat_id, user_id, role, joined_at, read_at) VALUES (?, ?, ?, ?, ?)',
        id, userId, userId === creatorId ? 'admin' : 'member', now, userId === creatorId ? now : 0,
      ]);
    }
    await this.batch(statements);
    return { id, members: memberIds };
  }

  async updateGroup(chatId: string, fields: { name: string; description: string; color: string }) {
    await this.run('UPDATE chats SET name = ?, description = ?, color = ? WHERE id = ?', fields.name, fields.description, fields.color, chatId);
  }

  async setGroupAvatar(chatId: string, key: string | null) {
    await this.run('UPDATE chats SET avatar = ? WHERE id = ?', key, chatId);
  }

  async addMembers(chatId: string, userIds: string[]) {
    const now = Date.now();
    await this.batch(userIds.map((userId): [string, ...unknown[]] => [
      `INSERT OR IGNORE INTO members (chat_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`, chatId, userId, now,
    ]));
  }

  async removeMember(chatId: string, userId: string) {
    await this.run('DELETE FROM members WHERE chat_id = ? AND user_id = ?', chatId, userId);
    // A group that loses its last admin hands the role to its longest-standing member.
    await this.run(
      `UPDATE members SET role = 'admin'
       WHERE chat_id = ?1
         AND NOT EXISTS (SELECT 1 FROM members WHERE chat_id = ?1 AND role = 'admin')
         AND user_id = (SELECT user_id FROM members WHERE chat_id = ?1 ORDER BY joined_at LIMIT 1)`,
      chatId,
    );
  }

  async setRole(chatId: string, userId: string, role: 'admin' | 'member') {
    await this.run('UPDATE members SET role = ? WHERE chat_id = ? AND user_id = ?', role, chatId, userId);
  }

  async setFlag(chatId: string, userId: string, flag: 'pinned' | 'muted', on: boolean) {
    await this.run(`UPDATE members SET ${flag} = ? WHERE chat_id = ? AND user_id = ?`, on ? 1 : 0, chatId, userId);
  }

  async clearHistory(chatId: string, userId: string) {
    const now = Date.now();
    await this.run('UPDATE members SET cleared_at = ?, read_at = MAX(read_at, ?) WHERE chat_id = ? AND user_id = ?', now, now, chatId, userId);
  }

  /** Marks the chat read up to now. Returns whether anything changed. */
  async markRead(chatId: string, userId: string) {
    const result = await this.run(
      `UPDATE members SET read_at = ?
       WHERE chat_id = ? AND user_id = ?
         AND read_at < COALESCE((SELECT MAX(created_at) FROM messages WHERE chat_id = ? AND sender_id != ?), 0)`,
      Date.now(), chatId, userId, chatId, userId,
    );
    return result.meta.changes > 0;
  }

  /** The viewer's chat list, newest activity first, pinned chats on top. */
  async inbox(viewerId: string) {
    const [chatsResult, lastResult, membersResult] = await this.batch([
      [`SELECT c.*, m.read_at, m.cleared_at, m.pinned, m.muted,
          (SELECT COUNT(*) FROM messages x
            WHERE x.chat_id = c.id AND x.created_at > MAX(m.read_at, m.cleared_at)
              AND x.sender_id != ?1 AND x.kind != 'system') AS unread
        FROM members m JOIN chats c ON c.id = m.chat_id
        WHERE m.user_id = ?1`, viewerId],
      [`SELECT * FROM (
          SELECT x.*, ROW_NUMBER() OVER (PARTITION BY x.chat_id ORDER BY x.created_at DESC) AS position
          FROM messages x JOIN members m ON m.chat_id = x.chat_id AND m.user_id = ?1
          WHERE x.created_at > m.cleared_at
        ) WHERE position = 1`, viewerId],
      [`SELECT y.* FROM members y
        WHERE y.chat_id IN (SELECT chat_id FROM members WHERE user_id = ?1)`, viewerId],
    ]);
    type InboxRow = ChatRow & { read_at: number; cleared_at: number; pinned: number; muted: number; unread: number };
    const chats = chatsResult.results as InboxRow[];
    const lastByChat = new Map((lastResult.results as MessageRow[]).map((message) => [message.chat_id, message]));
    const membersByChat = new Map<string, MemberRow[]>();
    for (const member of membersResult.results as MemberRow[]) {
      const group = membersByChat.get(member.chat_id) ?? [];
      group.push(member);
      membersByChat.set(member.chat_id, group);
    }

    const userIds = new Set<string>();
    for (const chat of chats) {
      for (const member of membersByChat.get(chat.id) ?? []) userIds.add(member.user_id);
    }
    const userOf = await this.usersByIds(userIds);

    return chats
      .map((chat) => {
        const members = membersByChat.get(chat.id) ?? [];
        const last = lastByChat.get(chat.id);
        return {
          id: chat.id,
          kind: chat.kind,
          ...identity(chat, members, viewerId, userOf),
          memberCount: members.length,
          pinned: chat.pinned === 1,
          muted: chat.muted === 1,
          unread: chat.unread,
          lastActivity: last?.created_at ?? chat.last_activity,
          lastMessage: last === undefined ? null : {
            id: last.id,
            kind: last.kind,
            preview: previewOf(last),
            senderId: last.sender_id,
            senderName: last.sender_id === viewerId ? 'You' : userOf(last.sender_id).name.split(' ')[0],
            createdAt: last.created_at,
            read: last.sender_id === viewerId && readByOthers(members, last),
          },
        };
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastActivity - a.lastActivity);
  }

  /** A chat with its members and its latest messages, as the viewer sees it. */
  async chatView(chatId: string, viewerId: string, limit: number) {
    const [chatResult, membersResult, messagesResult] = await this.batch([
      ['SELECT * FROM chats WHERE id = ?', chatId],
      ['SELECT * FROM members WHERE chat_id = ? ORDER BY joined_at', chatId],
      [`SELECT * FROM (
          SELECT * FROM messages
          WHERE chat_id = ?1 AND created_at > (SELECT cleared_at FROM members WHERE chat_id = ?1 AND user_id = ?2)
          ORDER BY created_at DESC LIMIT ?3
        ) ORDER BY created_at`, chatId, viewerId, limit + 1],
    ]);
    const chat = chatResult.results[0] as ChatRow | undefined;
    const members = membersResult.results as MemberRow[];
    const self = members.find((member) => member.user_id === viewerId);
    if (chat === undefined || self === undefined) {
      return null;
    }

    let messages = messagesResult.results as MessageRow[];
    const hasOlder = messages.length > limit;
    if (hasOlder) messages = messages.slice(1);

    const replyIds = messages.flatMap((message) => (message.reply_to === null ? [] : [message.reply_to]));
    const replies = replyIds.length === 0
      ? new Map<string, MessageRow>()
      : new Map((await this.all<MessageRow>('SELECT * FROM messages WHERE id IN (SELECT value FROM json_each(?))', list(replyIds)))
        .map((message) => [message.id, message]));

    const userIds = new Set(members.map((member) => member.user_id));
    for (const message of messages) {
      userIds.add(message.sender_id);
      for (const people of Object.values(parseReactions(message.reactions))) for (const id of people) userIds.add(id);
    }
    for (const reply of replies.values()) userIds.add(reply.sender_id);

    const gameIds = messages.flatMap((message) => {
      const game = parseMeta(message.meta).game;
      return message.kind === 'game' && game !== undefined ? [game] : [];
    });
    const gameRows = gameIds.length === 0 ? [] : await this.all<GameRow>(
      'SELECT * FROM games WHERE id IN (SELECT value FROM json_each(?))', list(gameIds),
    );
    for (const game of gameRows) for (const id of parseList(game.players)) userIds.add(id);
    const userOf = await this.usersByIds(userIds);
    const games = new Map(gameRows.map((game) => [game.id, gameSummary(game, viewerId, userOf)]));

    return {
      id: chat.id,
      kind: chat.kind,
      ...identity(chat, members, viewerId, userOf),
      description: chat.description,
      createdAt: chat.created_at,
      members: members.map((member) => ({ ...userOf(member.user_id), admin: member.role === 'admin' })),
      isAdmin: self.role === 'admin',
      pinned: self.pinned === 1,
      muted: self.muted === 1,
      hasOlder,
      messages: messages.map((message) => messageView(message, members, viewerId, userOf, replies, games)),
    };
  }

  // Messages

  async addMessage(fields: {
    chatId: string;
    senderId: string;
    kind: MessageKind;
    text: string;
    media?: string | null;
    duration?: number;
    replyTo?: string | null;
    forwarded?: boolean;
    meta?: MessageMeta | null;
  }) {
    const now = Date.now();
    const id = newId();
    await this.batch([
      [`INSERT INTO messages (id, chat_id, sender_id, kind, text, media, duration, reply_to, forwarded, created_at, meta)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, fields.chatId, fields.senderId, fields.kind, fields.text, fields.media ?? null, fields.duration ?? 0,
      fields.replyTo ?? null, fields.forwarded ? 1 : 0, now, fields.meta ? JSON.stringify(fields.meta) : null],
      ['UPDATE chats SET last_activity = ? WHERE id = ?', now, fields.chatId],
      // Sending a message means the sender has read everything before it.
      ['UPDATE members SET read_at = ? WHERE chat_id = ? AND user_id = ?', now, fields.chatId, fields.senderId],
    ]);
    return { id, createdAt: now };
  }

  message(id: string) {
    return this.first<MessageRow>('SELECT * FROM messages WHERE id = ?', id);
  }

  async editMessage(id: string, text: string) {
    await this.run('UPDATE messages SET text = ?, edited_at = ? WHERE id = ?', text, Date.now(), id);
  }

  async deleteMessage(id: string) {
    await this.run(`UPDATE messages SET deleted = 1, text = '', media = NULL, reactions = '{}' WHERE id = ?`, id);
  }

  /** Sets the viewer's reaction: one per person, and the same emoji again removes it. */
  async react(message: MessageRow, userId: string, emoji: string) {
    const reactions = parseReactions(message.reactions);
    const hadThis = reactions[emoji]?.includes(userId) ?? false;
    for (const key of Object.keys(reactions)) {
      reactions[key] = reactions[key].filter((id) => id !== userId);
      if (reactions[key].length === 0) delete reactions[key];
    }
    if (!hadThis) {
      reactions[emoji] = [...(reactions[emoji] ?? []), userId];
    }
    await this.run('UPDATE messages SET reactions = ? WHERE id = ?', JSON.stringify(reactions), message.id);
  }

  async star(message: MessageRow, userId: string) {
    const starred = parseList(message.starred_by);
    const next = starred.includes(userId) ? starred.filter((id) => id !== userId) : [...starred, userId];
    await this.run('UPDATE messages SET starred_by = ? WHERE id = ?', JSON.stringify(next), message.id);
  }

  async starred(viewerId: string) {
    const rows = await this.all<MessageRow & { chat_name: string; chat_kind: string }>(
      `SELECT x.* FROM messages x JOIN members m ON m.chat_id = x.chat_id AND m.user_id = ?1
       WHERE x.deleted = 0 AND EXISTS (SELECT 1 FROM json_each(x.starred_by) WHERE value = ?1)
       ORDER BY x.created_at DESC LIMIT 200`,
      viewerId,
    );
    const userOf = await this.usersByIds(rows.map((row) => row.sender_id));
    return rows.map((row) => ({
      id: row.id,
      chatId: row.chat_id,
      kind: row.kind,
      preview: previewOf(row),
      media: mediaUrl(row.media),
      sender: userOf(row.sender_id),
      createdAt: row.created_at,
    }));
  }

  /** Messages in the viewer's chats whose text contains the query. */
  async search(viewerId: string, query: string) {
    const pattern = `%${query.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
    const rows = await this.all<MessageRow>(
      `SELECT x.* FROM messages x JOIN members m ON m.chat_id = x.chat_id AND m.user_id = ?
       WHERE x.deleted = 0 AND x.kind IN ('text', 'image') AND x.created_at > m.cleared_at
         AND x.text LIKE ? ESCAPE '\\'
       ORDER BY x.created_at DESC LIMIT 50`,
      viewerId, pattern,
    );
    const userOf = await this.usersByIds(rows.map((row) => row.sender_id));
    return rows.map((row) => ({
      id: row.id,
      chatId: row.chat_id,
      text: row.text,
      sender: userOf(row.sender_id),
      createdAt: row.created_at,
    }));
  }

  // Stories

  /** Stories from the last day, grouped by person: the viewer first, then unseen ones. */
  async stories(viewerId: string) {
    const since = Date.now() - STORY_LIFETIME_MS;
    const [storiesResult, viewsResult, likesResult] = await this.batch([
      ['SELECT * FROM stories WHERE created_at > ? ORDER BY created_at', since],
      [`SELECT v.* FROM story_views v JOIN stories s ON s.id = v.story_id WHERE s.created_at > ?`, since],
      [`SELECT l.* FROM story_likes l JOIN stories s ON s.id = l.story_id WHERE s.created_at > ?`, since],
    ]);
    const stories = storiesResult.results as StoryRow[];
    const views = viewsResult.results as { story_id: string; user_id: string; at: number }[];
    const likes = likesResult.results as { story_id: string; user_id: string; at: number }[];
    const userOf = await this.usersByIds([
      ...stories.map((story) => story.user_id),
      ...views.map((view) => view.user_id),
      ...likes.map((like) => like.user_id),
    ]);

    const groups = new Map<string, { user: PublicUser; mine: boolean; allSeen: boolean; latest: number; items: ReturnType<typeof storyItem>[] }>();
    for (const story of stories) {
      const storyViews = views.filter((view) => view.story_id === story.id);
      const storyLikes = likes.filter((like) => like.story_id === story.id);
      const item = storyItem(story, storyViews, storyLikes, viewerId, userOf);
      let group = groups.get(story.user_id);
      if (group === undefined) {
        group = { user: userOf(story.user_id), mine: story.user_id === viewerId, allSeen: true, latest: 0, items: [] };
        groups.set(story.user_id, group);
      }
      group.items.push(item);
      group.latest = Math.max(group.latest, story.created_at);
      if (!item.seen && !group.mine) group.allSeen = false;
    }
    return [...groups.values()].sort((a, b) =>
      Number(b.mine) - Number(a.mine) || Number(a.allSeen) - Number(b.allSeen) || b.latest - a.latest);
  }

  async addStory(fields: { userId: string; kind: 'text' | 'image'; text: string; background: string; media: string | null }) {
    const id = newId();
    await this.run(
      'INSERT INTO stories (id, user_id, kind, text, background, media, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, fields.userId, fields.kind, fields.text, fields.background, fields.media, Date.now(),
    );
    return id;
  }

  story(id: string) {
    return this.first<StoryRow>('SELECT * FROM stories WHERE id = ?', id);
  }

  async viewStory(storyId: string, userId: string) {
    const result = await this.run('INSERT OR IGNORE INTO story_views (story_id, user_id, at) VALUES (?, ?, ?)', storyId, userId, Date.now());
    return result.meta.changes > 0;
  }

  async deleteStory(id: string) {
    await this.batch([
      ['DELETE FROM stories WHERE id = ?', id],
      ['DELETE FROM story_views WHERE story_id = ?', id],
      ['DELETE FROM story_likes WHERE story_id = ?', id],
    ]);
  }

  /** Likes or unlikes a story for this person. Returns whether it's liked now. */
  async toggleStoryLike(storyId: string, userId: string) {
    const removed = await this.run('DELETE FROM story_likes WHERE story_id = ? AND user_id = ?', storyId, userId);
    if (removed.meta.changes > 0) return false;
    await this.batch([
      ['INSERT OR IGNORE INTO story_likes (story_id, user_id, at) VALUES (?, ?, ?)', storyId, userId, Date.now()],
      // Liking means you saw it.
      ['INSERT OR IGNORE INTO story_views (story_id, user_id, at) VALUES (?, ?, ?)', storyId, userId, Date.now()],
    ]);
    return true;
  }

  // Games

  game(id: string) {
    return this.first<GameRow>('SELECT * FROM games WHERE id = ?', id);
  }

  async createGame(fields: { chatId: string; kind: string; createdBy: string; players: string[]; status: GameRow['status']; state: unknown }) {
    const id = newId();
    const now = Date.now();
    await this.run(
      `INSERT INTO games (id, chat_id, kind, status, created_by, players, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, fields.chatId, fields.kind, fields.status, fields.createdBy, JSON.stringify(fields.players),
      JSON.stringify(fields.state ?? {}), now, now,
    );
    return id;
  }

  /**
   * Saves a game only if nobody changed it since `version` was read, so two moves at once can't
   * both land. Returns whether it saved.
   */
  async saveGame(game: GameRow, fields: { status?: GameRow['status']; players?: string[]; state?: unknown; winner?: string | null }) {
    const result = await this.run(
      `UPDATE games SET status = ?, players = ?, state = ?, winner = ?, version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`,
      fields.status ?? game.status,
      fields.players === undefined ? game.players : JSON.stringify(fields.players),
      fields.state === undefined ? game.state : JSON.stringify(fields.state),
      fields.winner === undefined ? game.winner : fields.winner,
      Date.now(), game.id, game.version,
    );
    return result.meta.changes > 0;
  }

  /**
   * Points a finished game at its rematch, only if it still points where it did when read
   * (`expected`), so two people asking at once can't both create one. Returns whether it saved.
   */
  async linkRematch(gameId: string, rematchId: string, expected: string | null) {
    const result = await this.run(
      `UPDATE games SET rematch_id = ?, version = version + 1, updated_at = ? WHERE id = ? AND rematch_id IS ?`,
      rematchId, Date.now(), gameId, expected,
    );
    return result.meta.changes > 0;
  }

  /** The finished game a rematch was asked for from, if this game is one. */
  rematchOf(gameId: string) {
    return this.first<GameRow>('SELECT * FROM games WHERE rematch_id = ?', gameId);
  }

  async deleteGame(id: string) {
    await this.run('DELETE FROM games WHERE id = ?', id);
  }

  async gameView(id: string, viewerId: string) {
    const row = await this.game(id);
    if (row === null) return null;
    const userOf = await this.usersByIds(parseList(row.players));
    return { row, userOf };
  }

  // Calls

  call(id: string) {
    return this.first<CallRow>('SELECT * FROM calls WHERE id = ?', id);
  }

  async createCall(fields: { chatId: string; callerId: string; calleeId: string; video: boolean; offer: string }) {
    const id = newId();
    await this.run(
      `INSERT INTO calls (id, chat_id, caller_id, callee_id, video, status, offer, created_at)
       VALUES (?, ?, ?, ?, ?, 'ringing', ?, ?)`,
      id, fields.chatId, fields.callerId, fields.calleeId, fields.video ? 1 : 0, fields.offer, Date.now(),
    );
    return id;
  }

  /** Calls the person is in that are still ringing or running. */
  liveCalls(userId: string) {
    return this.all<CallRow>(
      `SELECT * FROM calls WHERE status IN ('ringing', 'active') AND (caller_id = ?1 OR callee_id = ?1) ORDER BY created_at DESC`,
      userId,
    );
  }

  /** Ringing calls nobody answered in time, and running calls nobody is in any more. */
  overdueCalls() {
    const now = Date.now();
    return this.all<CallRow>(
      `SELECT * FROM calls
       WHERE (status = 'ringing' AND created_at < ?)
          OR (status = 'active' AND COALESCE(pinged_at, answered_at, created_at) < ?)`,
      now - RING_TIMEOUT_MS, now - CALL_SILENCE_MS,
    );
  }

  /** A browser in the call says it's still there. */
  async pingCall(id: string, userId: string) {
    await this.run(
      `UPDATE calls SET pinged_at = ? WHERE id = ? AND status IN ('ringing', 'active') AND (caller_id = ? OR callee_id = ?)`,
      Date.now(), id, userId, userId,
    );
  }

  async answerCall(id: string, answer: string) {
    const result = await this.run(
      `UPDATE calls SET status = 'active', answer = ?, answered_at = ?, pinged_at = ? WHERE id = ? AND status = 'ringing'`,
      answer, Date.now(), Date.now(), id,
    );
    return result.meta.changes > 0;
  }

  /** Moves a ringing or running call to its final status. Returns false if it had already ended. */
  async finishCall(id: string, status: CallStatus) {
    const result = await this.run(
      `UPDATE calls SET status = ?, ended_at = ?, offer = NULL, answer = NULL WHERE id = ? AND status IN ('ringing', 'active')`,
      status, Date.now(), id,
    );
    return result.meta.changes > 0;
  }

  async callHistory(viewerId: string) {
    const rows = await this.all<CallRow>(
      `SELECT * FROM calls WHERE (caller_id = ?1 OR callee_id = ?1) ORDER BY created_at DESC LIMIT 100`,
      viewerId,
    );
    const userOf = await this.usersByIds(rows.flatMap((row) => [row.caller_id, row.callee_id]));
    return rows.map((row) => callView(row, viewerId, userOf));
  }

  // Media

  async putFile(ownerId: string, file: File) {
    const key = `${newId()}${extensionOf(file.type)}`;
    await this.files.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: file.type || 'application/octet-stream' },
      customMetadata: { owner: ownerId },
    });
    return key;
  }

  getFile(key: string) {
    return this.files.get(key);
  }
}

function extensionOf(type: string) {
  const known: Record<string, string> = {
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
    'audio/webm': '.webm', 'audio/ogg': '.ogg', 'audio/mp4': '.m4a', 'audio/mpeg': '.mp3',
  };
  return known[type.split(';')[0]] ?? '';
}

type UserLookup = (id: string) => PublicUser;

function identity(chat: ChatRow, members: MemberRow[], viewerId: string, userOf: UserLookup) {
  if (chat.kind === 'direct') {
    const peerId = members.find((member) => member.user_id !== viewerId)?.user_id ?? viewerId;
    const peer = userOf(peerId);
    return {
      title: peerId === viewerId ? `${peer.name} (You)` : peer.name,
      color: peer.color,
      avatar: peer.avatar,
      peerId,
    };
  }
  return { title: chat.name, color: chat.color, avatar: mediaUrl(chat.avatar), peerId: null };
}

function readByOthers(members: MemberRow[], message: MessageRow) {
  const others = members.filter((member) => member.user_id !== message.sender_id);
  return others.length > 0 && others.every((member) => member.read_at >= message.created_at);
}

function messageView(
  message: MessageRow,
  members: MemberRow[],
  viewerId: string,
  userOf: UserLookup,
  replies: Map<string, MessageRow>,
  games: Map<string, GameSummary>,
) {
  const reply = message.reply_to === null ? undefined : replies.get(message.reply_to);
  const deleted = message.deleted === 1;
  const meta = deleted ? {} : parseMeta(message.meta);
  return {
    id: message.id,
    senderId: message.sender_id,
    kind: message.kind,
    text: deleted ? '' : message.text,
    media: deleted ? null : mediaUrl(message.media),
    duration: message.duration,
    forwarded: message.forwarded === 1,
    createdAt: message.created_at,
    editedAt: message.edited_at,
    deleted,
    starred: parseList(message.starred_by).includes(viewerId),
    read: message.sender_id === viewerId && readByOthers(members, message),
    story: meta.story === undefined ? null : {
      ...meta.story,
      media: mediaUrl(meta.story.media),
      ownerName: meta.story.ownerId === viewerId ? 'You' : userOf(meta.story.ownerId).name,
    },
    game: meta.game === undefined ? null : games.get(meta.game) ?? null,
    reply: reply === undefined ? null : {
      id: reply.id,
      senderName: reply.sender_id === viewerId ? 'You' : userOf(reply.sender_id).name,
      color: userOf(reply.sender_id).color,
      preview: previewOf(reply),
      kind: reply.kind,
      media: reply.deleted === 1 ? null : mediaUrl(reply.media),
    },
    reactions: Object.entries(parseReactions(message.reactions))
      .filter(([, people]) => people.length > 0)
      .map(([emoji, people]) => ({
        emoji,
        count: people.length,
        mine: people.includes(viewerId),
        names: people.map((id) => (id === viewerId ? 'You' : userOf(id).name)).join(', '),
      })),
  };
}

function storyItem(
  story: StoryRow,
  views: { user_id: string; at: number }[],
  likes: { user_id: string; at: number }[],
  viewerId: string,
  userOf: UserLookup,
) {
  const likedBy = new Set(likes.map((like) => like.user_id));
  return {
    id: story.id,
    kind: story.kind,
    text: story.text,
    background: story.background,
    media: mediaUrl(story.media),
    createdAt: story.created_at,
    seen: views.some((view) => view.user_id === viewerId),
    liked: likedBy.has(viewerId),
    viewCount: views.length,
    likeCount: likes.length,
    // Only the author sees who viewed and liked a story.
    viewers: story.user_id === viewerId
      ? views.sort((a, b) => b.at - a.at).map((view) => ({ user: userOf(view.user_id), at: view.at, liked: likedBy.has(view.user_id) }))
      : [],
  };
}

export function callView(row: CallRow, viewerId: string, userOf: UserLookup) {
  const outgoing = row.caller_id === viewerId;
  return {
    id: row.id,
    chatId: row.chat_id,
    video: row.video === 1,
    status: row.status,
    outgoing,
    peer: userOf(outgoing ? row.callee_id : row.caller_id),
    createdAt: row.created_at,
    answeredAt: row.answered_at,
    endedAt: row.ended_at,
  };
}
