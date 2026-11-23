// Manual claims wait for an admin decision. Both manual and on-chain payments appear
// in the member history and the desk's payment ledger.
// Refusals are `error()` responses, so the page's `$forms` shows their message.
import { error, type ErrorResponse } from '@memoized-dom/server';
import { and, asc, count, desc, eq, getTableColumns, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { findPlan, isPaymentMethod, paymentMethods, planAxes } from '../../src/members/plans';
import type { PaymentForReview, PaymentSummary } from '../../src/members/membership';
import type { StaffMember } from '../../src/desk/analysis';
import { getAnalyst } from '../auth/auth';
import { payments, users } from '../database/schema';
import { triaxisDatabase } from '../database/sqlite';
import { approvedManualUsdt, paidTronTransfer } from '../payments/crypto/references';
import { receivingWallet, transactionHash } from '../payments/crypto/tron';
import { extendAccess } from './subscriptions';

type PaymentRow = typeof payments.$inferSelect;

/** A member may have this many payments waiting at once, so the queue cannot be flooded. */
const pendingLimit = 3;
export const paymentQueueKey = ['payment-queue'] as const;

function summaryOf(row: PaymentRow): PaymentSummary {
  return {
    id: row.id,
    planId: row.planId,
    axes: row.axes,
    months: row.months,
    amount: row.amount,
    method: row.method,
    reference: row.reference,
    status: row.status,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
  };
}

/** The payment details the owner has set, by method. Unset details are null. */
export function paymentInstructions() {
  const configured: Record<string, string | undefined> = {
    bank: process.env.TRIAXIS_PAY_BANK,
    mobile_money: process.env.TRIAXIS_PAY_MOBILE_MONEY,
    usdt: process.env.TRIAXIS_PAY_USDT,
  };
  const automaticUsdt = receivingWallet() !== null;
  return paymentMethods.filter(method => !automaticUsdt || method.id !== 'usdt').map(method => ({
    method: method.id,
    label: method.label,
    details: configured[method.id]?.trim() || null,
  }));
}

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
    const duplicate = database.select({ id: payments.id }).from(payments).where(and(
      eq(payments.method, method),
      eq(payments.reference, reference),
      or(eq(payments.status, 'approved'), and(eq(payments.status, 'pending'), eq(payments.userId, userId))),
    )).get();
    if (duplicate) {
      return refuse('This payment reference was already submitted. Check your payment history or contact Triaxis.', 409);
    }

    const waiting = database.select({ count: count() }).from(payments)
      .where(and(eq(payments.userId, userId), eq(payments.status, 'pending'))).get()?.count ?? 0;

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

export function listMemberPayments(userId: string): PaymentSummary[] {
  const rows = triaxisDatabase().select().from(payments).where(eq(payments.userId, userId))
    .orderBy(desc(payments.createdAt), desc(payments.id)).limit(20).all();
  return rows.map(summaryOf);
}

/** Every payment for the desk, waiting ones first. */
export function listPaymentsForReview(): PaymentForReview[] {
  const decider = alias(users, 'decider');
  const rows = triaxisDatabase().select({
    ...getTableColumns(payments),
    memberName: users.name,
    memberEmail: users.email,
    deciderName: decider.name,
  }).from(payments)
    .leftJoin(users, eq(users.id, payments.userId))
    .leftJoin(decider, eq(decider.id, payments.decidedBy))
    .orderBy(asc(sql`${payments.status} != 'pending'`), desc(payments.createdAt), desc(payments.id))
    .limit(200).all();

  return rows.map(row => ({
    ...summaryOf(row),
    member: { id: row.userId, name: row.memberName || row.memberEmail || 'Deleted member', email: row.memberEmail ?? '' },
    decidedBy: row.method === 'usdt_tron' ? 'TRON verification' : row.deciderName,
  }));
}

export async function readPaymentQueue(request: Request): Promise<PaymentForReview[] | null> {
  const staff = await getAnalyst(request);
  return staff?.role === 'admin' ? listPaymentsForReview() : null;
}

export function decidePayment(id: number, decision: 'approved' | 'rejected', admin: StaffMember) {
  if (admin.role !== 'admin') {
    return refuse('Only an admin can decide payments.', 403);
  }

  if (!Number.isSafeInteger(id) || id < 1) {
    return refuse('That payment does not exist.', 404);
  }

  return triaxisDatabase().transaction(database => {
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
        : database.select({ id: payments.id }).from(payments).where(and(
          eq(payments.method, payment.method),
          eq(payments.reference, payment.reference),
          eq(payments.status, 'approved'),
        )).get();
      if (used) {
        return refuse(`This reference was already approved on payment #${used.id}.`, 409);
      }
    }

    const now = new Date().toISOString();
    const row = database.update(payments).set({ status: decision, decidedBy: admin.id, decidedAt: now })
      .where(eq(payments.id, id)).returning().get();

    const summary = summaryOf(row);
    if (decision === 'approved') {
      extendAccess(database, { id: row.id, userId: row.userId, axes: row.axes, months: row.months }, now);
    }

    return { ...summary, memberId: row.userId };
  }, { behavior: 'immediate' });
}
