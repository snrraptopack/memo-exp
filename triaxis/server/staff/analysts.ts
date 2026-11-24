import { error } from '@memoized-dom/server';
import { and, eq } from 'drizzle-orm';
import type { StaffMember } from '../../src/desk/analysis';
import { users } from '../database/schema';
import { triaxisDatabase } from '../database/sqlite';
import { revokePendingAnalystInvitations } from './invitations/invitations';

export const analystRosterKey = ['analyst-roster'] as const;

export function listAnalysts() {
  return triaxisDatabase().select({ id: users.id, name: users.name, email: users.email })
    .from(users).where(eq(users.role, 'analyst')).orderBy(users.name, users.email).all();
}

export function revokeAnalystRole(staff: StaffMember, accountId: string) {
  if (staff.role !== 'admin') {
    return error({ message: 'Only admins can revoke analyst access.' }, { status: 403 });
  }
  if (typeof accountId !== 'string' || !accountId.trim()) {
    return error({ message: 'Choose an analyst to revoke.' }, { status: 400 });
  }

  return triaxisDatabase().transaction(database => {
    const now = new Date();
    const analyst = database.update(users).set({ role: 'user', updatedAt: now })
      .where(and(eq(users.id, accountId), eq(users.role, 'analyst')))
      .returning({ name: users.name, email: users.email }).get();
    if (!analyst) {
      return error({ message: 'This account no longer has the analyst role.' }, { status: 409 });
    }

    revokePendingAnalystInvitations(database, analyst.email.toLowerCase(), now.toISOString());
    return { name: analyst.name || analyst.email };
  }, { behavior: 'immediate' });
}
