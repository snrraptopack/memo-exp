import { DurableObject } from 'cloudflare:workers';
import type { Message } from '../../shared/chat';
import type { DraftMessage } from '../helpers/message';

const RECENT_MESSAGES = 100;
const RETAINED_MESSAGES = 500;
const SEND_WINDOW_MS = 10_000;
const SENDS_PER_WINDOW = 30;

const MESSAGE_FIELDS = 'id, author_id AS authorId, author, text, sent_at AS sentAt';
type MessageRow = Message & Record<string, SqlStorageValue>;

export class ChatRoom extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(context: DurableObjectState, env: Env) {
    super(context, env);
    this.sql = context.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        author_id TEXT NOT NULL,
        author TEXT NOT NULL,
        text TEXT NOT NULL,
        sent_at INTEGER NOT NULL,
        nonce TEXT NOT NULL,
        UNIQUE (author_id, nonce)
      );
      CREATE INDEX IF NOT EXISTS message_rate ON messages (author_id, sent_at);
    `);
  }

  async recent(): Promise<Message[]> {
    return this.sql.exec<MessageRow>(`SELECT ${MESSAGE_FIELDS} FROM messages ORDER BY id DESC LIMIT ?`, RECENT_MESSAGES)
      .toArray()
      .reverse();
  }

  async append(draft: DraftMessage): Promise<{ message: Message } | { limited: true }> {
    return this.ctx.storage.transactionSync(() => {
      const previous = this.sql.exec<MessageRow>(
        `SELECT ${MESSAGE_FIELDS} FROM messages WHERE author_id = ? AND nonce = ?`,
        draft.authorId,
        draft.nonce,
      ).toArray()[0];
      if (previous !== undefined) {
        return { message: previous };
      }

      const sentAt = Date.now();
      const rate = this.sql.exec<{ count: number }>(
        'SELECT COUNT(*) AS count FROM messages WHERE author_id = ? AND sent_at >= ?',
        draft.authorId,
        sentAt - SEND_WINDOW_MS,
      ).one();
      if (rate.count >= SENDS_PER_WINDOW) {
        return { limited: true };
      }

      const message = this.sql.exec<MessageRow>(
        `INSERT INTO messages (author_id, author, text, sent_at, nonce) VALUES (?, ?, ?, ?, ?) RETURNING ${MESSAGE_FIELDS}`,
        draft.authorId,
        draft.author,
        draft.text,
        sentAt,
        draft.nonce,
      ).one();
      this.sql.exec('DELETE FROM messages WHERE id <= ?', message.id - RETAINED_MESSAGES);

      return { message };
    });
  }
}
