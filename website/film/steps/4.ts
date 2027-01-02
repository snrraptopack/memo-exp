import { DatabaseSync } from 'node:sqlite';
import { define } from '../define';

const db = new DatabaseSync('todos.db');
db.exec('create table if not exists todos (text)');

export const getTodos = define.function({
  async get() {
    const rows = db.prepare('select text from todos').all();
    return rows as { text: string }[];
  },

  live: () => ['todos'],
});

export const addTodo = define.function({
  async post(context, text: string) {
    db.prepare('insert into todos values (?)').run(text);
  },

  updates: () => ['todos'],
});
