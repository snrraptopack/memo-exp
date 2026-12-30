import { DurableObject } from 'cloudflare:workers';
import type { Message, Person, RoomContent, RoomInfo, RoomSummary } from '../../shared/chat';

/** How many messages a room shows, and how many it keeps. */
const SHOWN_MESSAGES = 100;
const KEPT_MESSAGES = 1000;

/** How many messages one person may send in how long, in milliseconds. */
const SENDS_PER_WINDOW = 15;
const SEND_WINDOW = 10_000;

/** A message as the database holds it. */
type MessageRow = {
  id: number;
  authorId: string;
  authorName: string;
  authorFace: string;
  text: string;
  sentAt: number;
};

const MESSAGE_COLUMNS = `
  id,
  author_id AS authorId,
  author_name AS authorName,
  author_face AS authorFace,
  text,
  sent_at AS sentAt
`;

/**
 * One chat room, with its messages in a database of its own. Cloudflare runs one copy of each room
 * for the whole world and gives it one call at a time, so two people writing at once never
 * overwrite each other.
 *
 * A room exists once someone creates it. Asking for any other code finds an object with nothing
 * in it, which stores nothing, so guessing codes leaves nothing behind.
 */
export class Room extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(context: DurableObjectState, env: Env) {
    super(context, env);
    this.sql = context.storage.sql;
  }

  /** Set the room up. False when it exists already. */
  async create(info: RoomInfo): Promise<boolean> {
    if (this.info() !== undefined) {
      return false;
    }

    this.sql.exec(`
      CREATE TABLE room (
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        emoji TEXT NOT NULL
      );
      CREATE TABLE messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_face TEXT NOT NULL,
        text TEXT NOT NULL,
        sent_at INTEGER NOT NULL
      );
      CREATE INDEX messages_by_author ON messages (author_id, sent_at);
      CREATE TABLE reactions (
        message_id INTEGER NOT NULL,
        emoji TEXT NOT NULL,
        person_id TEXT NOT NULL,
        PRIMARY KEY (message_id, emoji, person_id)
      );
    `);
    this.sql.exec('INSERT INTO room (code, name, emoji) VALUES (?, ?, ?)', info.code, info.name, info.emoji);
    return true;
  }

  /** The room with its newest messages, oldest first. Null when there is no such room. */
  async content(): Promise<RoomContent | null> {
    const info = this.info();
    if (info === undefined) {
      return null;
    }

    const { people } = this.sql
      .exec<{ people: number }>('SELECT COUNT(DISTINCT author_id) AS people FROM messages')
      .one();
    return { ...info, people, messages: this.newest(SHOWN_MESSAGES) };
  }

  /** The room with its newest message only. Null when there is no such room. */
  async summary(): Promise<RoomSummary | null> {
    const info = this.info();
    return info === undefined ? null : { ...info, latest: this.newest(1)[0] ?? null };
  }

  /** Add a message from `author`, unless they are sending too fast. */
  async send(author: Person, text: string): Promise<'sent' | 'too-fast' | 'no-room'> {
    if (this.info() === undefined) {
      return 'no-room';
    }

    const now = Date.now();
    const { recent } = this.sql
      .exec<{ recent: number }>(
        'SELECT COUNT(*) AS recent FROM messages WHERE author_id = ? AND sent_at > ?',
        author.id,
        now - SEND_WINDOW,
      )
      .one();
    if (recent >= SENDS_PER_WINDOW) {
      return 'too-fast';
    }

    const { id } = this.sql
      .exec<{ id: number }>(
        `INSERT INTO messages (author_id, author_name, author_face, text, sent_at)
         VALUES (?, ?, ?, ?, ?) RETURNING id`,
        author.id,
        author.name,
        author.face,
        text,
        now,
      )
      .one();

    // The oldest messages make room for the newest.
    this.sql.exec('DELETE FROM messages WHERE id <= ?', id - KEPT_MESSAGES);
    this.sql.exec('DELETE FROM reactions WHERE message_id <= ?', id - KEPT_MESSAGES);
    return 'sent';
  }

  /** Answer a message with an emoji, or take the answer back. False when there is no such message. */
  async react(personId: string, messageId: number, emoji: string): Promise<boolean> {
    if (this.info() === undefined) {
      return false;
    }
    const exists = this.sql.exec('SELECT 1 FROM messages WHERE id = ?', messageId).toArray().length > 0;
    if (!exists) {
      return false;
    }

    const removed = this.sql.exec(
      'DELETE FROM reactions WHERE message_id = ? AND emoji = ? AND person_id = ?',
      messageId,
      emoji,
      personId,
    ).rowsWritten > 0;
    if (!removed) {
      this.sql.exec(
        'INSERT INTO reactions (message_id, emoji, person_id) VALUES (?, ?, ?)',
        messageId,
        emoji,
        personId,
      );
    }
    return true;
  }

  /** What the room is called, or undefined when nobody has created it. */
  private info(): RoomInfo | undefined {
    const created = this.sql
      .exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'room'")
      .toArray().length > 0;
    return created
      ? this.sql.exec<{ code: string; name: string; emoji: string }>('SELECT code, name, emoji FROM room').one()
      : undefined;
  }

  /** The newest `count` messages with their reactions, oldest first. */
  private newest(count: number): Message[] {
    const rows = this.sql
      .exec<MessageRow>(`SELECT ${MESSAGE_COLUMNS} FROM messages ORDER BY id DESC LIMIT ?`, count)
      .toArray()
      .reverse();
    const oldest = rows[0]?.id ?? 0;

    // Each message's reactions, by emoji, in the order the first of each came.
    const reactions = new Map<number, Map<string, string[]>>();
    const given = this.sql.exec<{ messageId: number; emoji: string; personId: string }>(
      `SELECT message_id AS messageId, emoji, person_id AS personId
       FROM reactions WHERE message_id >= ? ORDER BY rowid`,
      oldest,
    );
    for (const { messageId, emoji, personId } of given) {
      const ofMessage = reactions.get(messageId) ?? new Map<string, string[]>();
      reactions.set(messageId, ofMessage);
      ofMessage.set(emoji, [...ofMessage.get(emoji) ?? [], personId]);
    }

    return rows.map((row) => ({
      id: row.id,
      author: { id: row.authorId, name: row.authorName, face: row.authorFace },
      text: row.text,
      sentAt: row.sentAt,
      reactions: [...reactions.get(row.id) ?? []].map(([emoji, people]) => ({ emoji, people })),
    }));
  }
}
