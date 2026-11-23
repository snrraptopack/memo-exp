import { eq } from 'drizzle-orm';
import { users } from '../database/schema';
import { triaxisDatabase } from '../database/sqlite';

export function accountByEmail(email: string) {
  return triaxisDatabase().select({ role: users.role, emailVerified: users.emailVerified })
    .from(users).where(eq(users.email, email)).get();
}
