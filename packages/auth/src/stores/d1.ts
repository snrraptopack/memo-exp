import type { AuthUser } from '../types';
import type { AuthSchemaOptions } from './schema';
import { sqlStore, type SqlAuthStore } from './sql';

/**
 * Minimal structural subset of a Cloudflare D1 prepared statement so `@auwla/auth`
 * works on Cloudflare Workers without requiring `@cloudflare/workers-types`.
 */
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ readonly success?: boolean; readonly meta?: { readonly changes?: number } }>;
}

/**
 * Minimal structural subset of Cloudflare Workers `D1Database`.
 * Any SQLite-backed adapter implementing `.prepare(sql).bind(...).first()/.run()`
 * also satisfies this contract.
 */
export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export type D1StoreOptions = AuthSchemaOptions;

/** `AuthStore` backed by Cloudflare D1, with a `migrate()` helper for creating tables. */
export type D1AuthStore<TUser extends AuthUser = AuthUser> = SqlAuthStore<TUser>;

/** Accounts and sessions in Cloudflare D1: `d1Store(ctx.platform.env.DB)`. */
export function d1Store<TUser extends AuthUser = AuthUser>(
  db: D1DatabaseLike,
  options?: D1StoreOptions,
): D1AuthStore<TUser> {
  const statement = (sql: string, values: readonly unknown[]): D1PreparedStatementLike =>
    values.length === 0 ? db.prepare(sql) : db.prepare(sql).bind(...values);

  return sqlStore<TUser>({
    dialect: 'sqlite',
    first(sql, values) {
      return statement(sql, values).first();
    },
    async run(sql, values) {
      await statement(sql, values).run();
    },
  }, options);
}
