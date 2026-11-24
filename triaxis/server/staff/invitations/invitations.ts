import { error } from '@memoized-dom/server';
import { and, eq, isNull } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import type { StaffMember } from '../../../src/desk/analysis';
import { accountByEmail } from '../../auth/accounts';
import { isStaffRole } from '../../auth/auth';
import { analystInvitations, users } from '../../database/schema';
import { triaxisDatabase, type TriaxisQueries } from '../../database/sqlite';
import { getMember } from '../../members/access';
import { sendEmail } from '../../email/resend';
import { analystInvitationEmail } from '../../email/templates';

const lifetimeMs = 72 * 60 * 60 * 1_000;

function invitationHash(token: unknown) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return createHash('sha256').update(token).digest('hex');
}

function findInvitation(database: TriaxisQueries, tokenHash: string) {
  return database.select().from(analystInvitations).where(eq(analystInvitations.tokenHash, tokenHash)).get();
}

export function revokePendingAnalystInvitations(database: TriaxisQueries, email: string, revokedAt: string) {
  database.update(analystInvitations).set({ revokedAt }).where(and(
    eq(analystInvitations.email, email),
    isNull(analystInvitations.revokedAt),
    isNull(analystInvitations.acceptedAt),
  )).run();
}

export async function inviteAnalyst(request: Request, input: string, staff: StaffMember) {
  if (staff.role !== 'admin') {
    return error({ message: 'Only admins can invite analysts.' }, { status: 403 });
  }

  const email = typeof input === 'string' ? input.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return error({ message: 'Enter a valid email address.' }, { status: 400 });
  }

  const token = randomBytes(32).toString('base64url');
  const origin = process.env.BETTER_AUTH_URL?.trim() || new URL(request.url).origin;
  const url = new URL(`/analyst-invite/${token}`, origin).toString();

  const result = triaxisDatabase().transaction(database => {
    const account = database.select({ role: users.role }).from(users).where(eq(users.email, email)).get();
    if (isStaffRole(account?.role)) {
      return error({ message: 'This account already has access to the desk.' }, { status: 409 });
    }

    const now = Date.now();
    const issuedAt = new Date(now).toISOString();
    const expiresAt = new Date(now + lifetimeMs).toISOString();
    revokePendingAnalystInvitations(database, email, issuedAt);
    database.insert(analystInvitations).values({
      tokenHash: invitationHash(token)!, email, invitedBy: staff.id, issuedAt, expiresAt,
    }).run();
    return { email, url, expiresAt };
  }, { behavior: 'immediate' });

  if (result instanceof Response) return result;
  return { ...result, delivery: await sendEmail(email, analystInvitationEmail(url)) };
}

export async function viewAnalystInvitation(request: Request, token: string) {
  const tokenHash = invitationHash(token);
  if (!tokenHash) return null;

  const invitation = findInvitation(triaxisDatabase(), tokenHash);
  if (!invitation || invitation.revokedAt || invitation.expiresAt <= new Date().toISOString()) return null;

  const signedIn = await getMember(request);
  if (invitation.acceptedAt) {
    return signedIn && invitation.acceptedBy === signedIn.member.id && signedIn.member.staffRole
      ? { accepted: true as const }
      : null;
  }

  const account = accountByEmail(invitation.email);
  return {
    accepted: false as const,
    email: invitation.email,
    token,
    accountExists: Boolean(account),
    needsVerification: account?.emailVerified === false,
    signedInAsInvitee: signedIn?.member.email.toLowerCase() === invitation.email,
  };
}

export function acceptInvitation(token: string, memberId: string) {
  const tokenHash = invitationHash(token);
  if (!tokenHash) return unavailable();

  return triaxisDatabase().transaction(database => {
    const invitation = findInvitation(database, tokenHash);
    const now = new Date();
    const acceptedAt = now.toISOString();
    if (!invitation || invitation.revokedAt || invitation.expiresAt <= acceptedAt) return unavailable();

    const account = database.select({ email: users.email, role: users.role, emailVerified: users.emailVerified }).from(users)
      .where(eq(users.id, memberId)).get();
    if (account?.email.toLowerCase() !== invitation.email) {
      return error({ message: 'Sign in with the email address this invitation was sent to.' }, { status: 403 });
    }
    if (!account.emailVerified) {
      return error({ message: 'Verify your email address before accepting the invitation.' }, { status: 403 });
    }
    if (invitation.acceptedAt) {
      return invitation.acceptedBy === memberId && isStaffRole(account.role) ? { accepted: true as const } : unavailable();
    }

    if (!isStaffRole(account.role)) {
      database.update(users).set({ role: 'analyst', updatedAt: now }).where(eq(users.id, memberId)).run();
    }
    database.update(analystInvitations).set({ acceptedAt, acceptedBy: memberId })
      .where(eq(analystInvitations.tokenHash, tokenHash)).run();
    return { accepted: true as const };
  }, { behavior: 'immediate' });
}

function unavailable() {
  return error({ message: 'This invitation is no longer available. Ask a Triaxis admin for a new link.' }, { status: 404 });
}
