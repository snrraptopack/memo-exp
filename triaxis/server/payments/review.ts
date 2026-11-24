import { error, type ErrorResponse } from '@memoized-dom/server';
import { and, eq } from 'drizzle-orm';
import type { StaffMember } from '../../src/desk/analysis';
import { payments } from '../database/schema';
import { triaxisDatabase } from '../database/sqlite';
import { updateMemberAccess } from '../members/live';
import { extendAccess } from '../members/subscriptions';
import { approvedManualUsdt, paidTronTransfer } from './crypto/references';
import { transactionHash } from './crypto/tron';
import { summaryOf } from './ledger';

/** A refusal the member or admin should read, as the call's error. */
function refuse(message: string, status: number): ErrorResponse {
  return error({ message }, { status });
}

export function decidePayment(id: number, decision: string, admin: StaffMember) {
  if (admin.role !== 'admin') {
    return refuse('Only an admin can decide payments.', 403);
  }

  if (decision !== 'approved' && decision !== 'rejected') {
    return refuse('Approve or reject the payment.', 400);
  }

  if (!Number.isSafeInteger(id) || id < 1) {
    return refuse('That payment does not exist.', 404);
  }

  const result = triaxisDatabase().transaction(database => {
    const payment = database.select().from(payments).where(eq(payments.id, id)).get();

    if (!payment) {
      return refuse('That payment does not exist.', 404);
    }

    if (payment.status !== 'pending') {
      return refuse('This payment was already decided.', 409);
    }

    if (decision === 'approved') {
      // Older claims and claims from different accounts can share a reference. Only one may grant access.
      const hash = payment.method === 'usdt' ? transactionHash(payment.reference) : null;
      const used = hash
        ? paidTronTransfer(database, hash) ?? approvedManualUsdt(database, hash)
        : database.select({ id: payments.id })
          .from(payments)
          .where(and(
            eq(payments.method, payment.method),
            eq(payments.reference, payment.reference),
            eq(payments.status, 'approved'),
          ))
          .get();

      if (used) {
        return refuse(`This reference was already approved on payment #${used.id}.`, 409);
      }
    }

    const now = new Date().toISOString();
    const row = database.update(payments)
      .set({ status: decision, decidedBy: admin.id, decidedAt: now })
      .where(eq(payments.id, id))
      .returning()
      .get();

    if (decision === 'approved') {
      extendAccess(database, row, now);
    }

    return { ...summaryOf(row), memberId: row.userId };
  }, { behavior: 'immediate' });

  if (result instanceof Response) {
    return result;
  }

  const { memberId, ...payment } = result;
  updateMemberAccess(memberId);

  return payment;
}
