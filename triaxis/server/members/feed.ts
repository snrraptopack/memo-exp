import type { AxisAccess, MemberBilling, MemberFeed } from '../../src/members/membership';
import { accessFor, getMember, signalsFor } from './access';
import { listMemberPayments } from './payments';

export async function readBilling(request: Request): Promise<MemberBilling | null> {
  // A live connection can outlast a session. Recheck the cookie and role on every read.
  const signedIn = await getMember(request);
  if (!signedIn) return null;

  return {
    access: accessFor(signedIn),
    payments: listMemberPayments(signedIn.member.id),
  };
}

export async function readFeed(request: Request): Promise<MemberFeed | null> {
  const billing = await readBilling(request);
  if (!billing) return null;

  return { ...billing, signals: signalsFor(billing.access) };
}

/** A payment or publication invalidates the query immediately. Expiry can arrive by itself. */
export function nextAccessCheck(access: AxisAccess[]): `${number}s` {
  const now = Date.now();
  const nextExpiry = access.reduce((soonest, axis) => {
    if (!axis.active || !axis.expiresAt) return soonest;
    return Math.min(soonest, Date.parse(axis.expiresAt));
  }, now + 5 * 60_000);
  const seconds = Math.max(1, Math.ceil((nextExpiry - now) / 1_000));
  return `${seconds}s`;
}
