import type { MemberBilling } from '../../src/members/membership';
import type { triaxisDatabase } from '../database/sqlite';
import { accessFor, getMember } from '../members/access';
import { listOpenCheckouts } from './crypto/hosted';
import { listMemberPayments } from './ledger';

export async function readBilling(request: Request, desk: ReturnType<typeof triaxisDatabase>): Promise<MemberBilling | null> {
  const signedIn = await getMember(request);
  if (!signedIn) {
    return null;
  }

  const { id } = signedIn.member;

  return {
    access: accessFor(signedIn),
    payments: listMemberPayments(id, desk),
    checkouts: listOpenCheckouts(desk, id),
  };
}
