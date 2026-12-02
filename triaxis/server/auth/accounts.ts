import { and, eq } from 'drizzle-orm';
import { users } from '#server/database/schema';
import { triaxisDatabase } from '#server/database/sqlite';

export function accountByEmail(email: string) {
  return triaxisDatabase().select({ id: users.id, role: users.role, emailVerified: users.emailVerified })
    .from(users).where(eq(users.email, email)).get();
}

/** A completed email recovery proves control of the address, including for a new owner. */
export function verifyRecoveredEmail(id: string, email: string) {
  triaxisDatabase().update(users).set({ emailVerified: true, updatedAt: new Date() })
    .where(and(eq(users.id, id), eq(users.email, email), eq(users.emailVerified, false))).run();
}
