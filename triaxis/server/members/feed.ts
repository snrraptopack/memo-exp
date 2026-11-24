import type { AxisAccess, MemberFeed } from '../../src/members/membership';
import { listMemberPayments } from '../payments/ledger';
import { accessFor, getMember, signalsFor } from './access';

export async function readFeed(request: Request): Promise<MemberFeed | null> {
  const signedIn = await getMember(request);
  if (!signedIn) return null;
  const access = accessFor(signedIn);
  return { access, payments: listMemberPayments(signedIn.member.id), signals: signalsFor(access) };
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
