import type { AuthUser } from '../types';
import type { AuthSchemaOptions } from './schema';
import { sqlStore, type SqlAuthStore } from './sql';

/** What `sqliteStore` uses of a SQLite database: `bun:sqlite`, `node:sqlite` and `better-sqlite3` all have it. */
export interface SqliteDatabaseLike {
  prepare(sql: string): {
    // `any`: each of them types its parameters its own way.
    get(...values: any[]): unknown;
    run(...values: any[]): unknown;
  };
}

type Statement = ReturnType<SqliteDatabaseLike['prepare']>;

/**
 * Accounts and sessions in a SQLite file:
 *
 *     const store = sqliteStore(new Database('app.db')); // bun:sqlite
 *     await store.migrate();
 */
export function sqliteStore<TUser extends AuthUser = AuthUser>(
  db: SqliteDatabaseLike,
  options?: AuthSchemaOptions,
): SqlAuthStore<TUser> {
  // The store has a fixed set of statements, so each is prepared once. `migrate()` changes the
  // tables they read, and runs each of its own once.
  const prepared = new Map<string, Statement>();
  const statement = (sql: string): Statement => {
    let found = prepared.get(sql);
    if (found === undefined) prepared.set(sql, found = db.prepare(sql));
    return found;
  };

  return sqlStore<TUser>({
    dialect: 'sqlite',
    async first(sql, values) {
      return (statement(sql).get(...values) ?? null) as Record<string, unknown> | null;
    },
    async run(sql, values) {
      (/^(?:CREATE|ALTER)\b/.test(sql) ? db.prepare(sql) : statement(sql)).run(...values);
    },
  }, options);
}
