import type { MemberBilling } from '../../src/members/membership';
import { accessFor, getMember } from '../members/access';
import { listOpenCryptoInvoices } from './crypto/invoices';
import { listMemberPayments } from './ledger';

export async function readBilling(request: Request): Promise<MemberBilling | null> {
  const signedIn = await getMember(request);
  if (!signedIn) {
    return null;
  }

  const { id } = signedIn.member;

  return {
    access: accessFor(signedIn),
    payments: listMemberPayments(id),
    checkouts: listOpenCryptoInvoices(id),
  };
}
