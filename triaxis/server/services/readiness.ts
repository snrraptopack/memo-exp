import { neon } from '@neondatabase/serverless';
import { define } from '../define';

export const readiness = define.service('readiness', () => {
  const url = process.env.DATABASE_URL?.trim();
  let sql: ReturnType<typeof neon> | undefined;

  return {
    async check() {
      if (!url) return false;

      return Promise.resolve().then(() => {
        sql ??= neon(url);
        return sql.query('SELECT 1', [], { fetchOptions: { signal: AbortSignal.timeout(5_000) } });
      })
        .then(() => true, () => false);
    },
  };
});
