import type { AuthUser } from '../types';
import type { AuthSchemaOptions } from './schema';
import { sqlStore, type SqlAuthStore } from './sql';

/**
 * What `postgresStore` uses of a Postgres client: `query` from `pg` (a `Pool` or a `Client`), Neon and
 * PGlite, or `unsafe` from `postgres` (postgres.js) and `Bun.sql`.
 */
export type PostgresClientLike =
  // `any`: each of them types its values and rows its own way.
  | { query(text: string, values?: any[]): Promise<{ readonly rows: readonly any[] }> }
  | { unsafe(text: string, values?: any[]): PromiseLike<readonly any[]> };

/**
 * Accounts and sessions in Postgres, with the client the app already has:
 *
 *     const store = postgresStore(new Pool({ connectionString })); // or postgres(url), or Bun.sql
 *     await store.migrate();
 */
export function postgresStore<TUser extends AuthUser = AuthUser>(
  client: PostgresClientLike,
  options?: AuthSchemaOptions,
): SqlAuthStore<TUser> {
  const rowsOf = async (sql: string, values: readonly unknown[]): Promise<readonly unknown[]> => {
    // In a statement with values, each `?` is one. Without any, a `?` is the app's own, in the
    // default of one of its `userColumns`.
    let index = 0;
    const text = values.length === 0 ? sql : sql.replace(/\?/g, () => `$${++index}`);
    // Not wrapped in a function of its own: `sql.unsafe` and `pool.query` read `this`.
    return 'unsafe' in client
      ? await client.unsafe(text, [...values])
      : (await client.query(text, [...values])).rows;
  };

  return sqlStore<TUser>({
    dialect: 'postgres',
    async first(sql, values) {
      return ((await rowsOf(sql, values))[0] ?? null) as Record<string, unknown> | null;
    },
    async run(sql, values) {
      await rowsOf(sql, values);
    },
  }, options);
}
