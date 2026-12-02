import { hashPassword } from 'better-auth/crypto';
import { and, eq, like } from 'drizzle-orm';
import { authAccounts, authSessions, authVerifications, users } from '#server/database/schema';
import { triaxisDatabase } from '#server/database/sqlite';

export function temporaryOwnerPassword() {
  return `${crypto.randomUUID()}${crypto.randomUUID()}`;
}

/** Only the operator CLI can promote an existing account. Invalidate its old sign-in first. */
export async function prepareExistingOwner(email: string) {
  const password = await hashPassword(temporaryOwnerPassword());

  return triaxisDatabase().transaction(database => {
    const user = database.select({ id: users.id, role: users.role }).from(users).where(eq(users.email, email)).get();
    if (!user) throw new Error('The configured owner account no longer exists. Run setup again.');
    if (user.role === 'admin') return;

    const now = new Date();
    const updated = database.update(authAccounts).set({ password, updatedAt: now })
      .where(and(eq(authAccounts.userId, user.id), eq(authAccounts.providerId, 'credential')))
      .returning({ userId: authAccounts.userId }).all();
    if (updated.length !== 1) throw new Error('Owner setup expected one password credential for this account.');

    database.delete(authSessions).where(eq(authSessions.userId, user.id)).run();
    database.delete(authVerifications).where(and(
      eq(authVerifications.value, user.id), like(authVerifications.identifier, 'reset-password:%'),
    )).run();
    database.update(users).set({ role: 'admin', emailVerified: false, updatedAt: now }).where(eq(users.id, user.id)).run();
  }, { behavior: 'immediate' });
}
