import { error, type ErrorResponse } from '@memoized-dom/server';
import { and, count, eq, or } from 'drizzle-orm';
import { findPlan, isPaymentMethod, planAxes } from '../../src/members/plans';
import type { Member } from '../../src/members/membership';
import { payments } from '../database/schema';
import { triaxisDatabase } from '../database/sqlite';
import { updateMemberAccess } from '../members/live';
import { approvedManualUsdt, paidTronTransfer } from './crypto/references';
import { receivingWallet, transactionHash } from './crypto/tron';
import { summaryOf } from './ledger';

/** A member may have this many payments waiting at once, so the queue cannot be flooded. */
const pendingLimit = 3;

/** A refusal the member or admin should read, as the call's error. */
function refuse(message: string, status: number): ErrorResponse {
  return error({ message }, { status });
}

export function submitPayment(userId: string, planId: string, chosenAxis: string, method: string, rawReference: string) {
  const plan = findPlan(planId);
  if (!plan || plan.price === null) {
    return refuse('Choose a plan that is on sale.', 400);
  }

  const covered = planAxes(plan, chosenAxis);
  if (covered.length === 0) {
    return refuse('Choose the axis this plan is for.', 400);
  }

  if (!isPaymentMethod(method)) {
    return refuse('Choose how you paid.', 400);
  }

  if (method === 'usdt' && receivingWallet()) {
    return refuse('Open the USDT checkout to verify a TRON transaction.', 400);
  }

  const reference = typeof rawReference === 'string' ? rawReference.trim() : '';
  if (reference.length < 3 || reference.length > 120) {
    return refuse('Enter the payment reference, between 3 and 120 characters.', 400);
  }

  const amount = plan.price;

  return triaxisDatabase().transaction(database => {
    const hash = method === 'usdt' ? transactionHash(reference) : null;
    if (hash && (paidTronTransfer(database, hash) || approvedManualUsdt(database, hash))) {
      return refuse('This transaction has already been credited.', 409);
    }

    const duplicate = database.select({ id: payments.id })
      .from(payments)
      .where(and(
        eq(payments.method, method),
        eq(payments.reference, reference),
        or(eq(payments.status, 'approved'), and(eq(payments.status, 'pending'), eq(payments.userId, userId))),
      ))
      .get();

    if (duplicate) {
      return refuse('This payment reference was already submitted. Check your payment history or contact Triaxis.', 409);
    }

    const waiting = database.select({ count: count() })
      .from(payments)
      .where(and(eq(payments.userId, userId), eq(payments.status, 'pending')))
      .get()?.count ?? 0;

    if (waiting >= pendingLimit) {
      return refuse(`You already have ${waiting} payments waiting for approval. Wait for those to be checked first.`, 429);
    }

    const row = database.insert(payments).values({
      userId,
      planId: plan.id,
      axes: covered,
      months: plan.months,
      amount,
      currency: 'USD',
      method,
      reference,
      status: 'pending',
      createdAt: new Date().toISOString(),
    }).returning().get();

    return summaryOf(row);
  }, { behavior: 'immediate' });
}

export function claimForMember(member: Member, planId: string, axis: string, method: string, reference: string) {
  if (member.staffRole === 'admin') {
    return error({ message: 'Your account already has lifetime access to every axis.' }, { status: 403 });
  }

  const payment = submitPayment(member.id, planId, axis, method, reference);
  if (!(payment instanceof Response)) {
    updateMemberAccess(member.id);
  }

  return payment;
}
