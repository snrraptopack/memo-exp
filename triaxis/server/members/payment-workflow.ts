import { error } from '@memoized-dom/server';
import type { StaffMember } from '../../src/desk/analysis';
import type { Member } from '../../src/members/membership';
import { updateMemberAccess } from './live';
import { decidePayment, submitPayment } from './payments';

export function claimForMember(member: Member, planId: string, axis: string, method: string, reference: string) {
  if (member.staffRole === 'admin') {
    return error({ message: 'Your account already has lifetime access to every axis.' }, { status: 403 });
  }

  const payment = submitPayment(member.id, planId, axis, method, reference);
  if (!(payment instanceof Response)) updateMemberAccess(member.id);
  return payment;
}

export function reviewClaim(id: number, decision: 'approved' | 'rejected', staff: StaffMember) {
  if (decision !== 'approved' && decision !== 'rejected') {
    return error({ message: 'Approve or reject the payment.' }, { status: 400 });
  }

  const result = decidePayment(id, decision, staff);
  if (result instanceof Response) return result;

  const { memberId, ...payment } = result;
  updateMemberAccess(memberId);
  return payment;
}
