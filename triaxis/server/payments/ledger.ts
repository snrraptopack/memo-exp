import { asc, desc, eq, getTableColumns, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { PaymentForReview, PaymentSummary } from '../../src/members/membership';
import { payments, users } from '../database/schema';
import { triaxisDatabase } from '../database/sqlite';

type PaymentRow = typeof payments.$inferSelect;

export function summaryOf(row: PaymentRow): PaymentSummary {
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

export function listMemberPayments(userId: string): PaymentSummary[] {
  const rows = triaxisDatabase().select()
    .from(payments)
    .where(eq(payments.userId, userId))
    .orderBy(desc(payments.createdAt), desc(payments.id))
    .limit(20)
    .all();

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
  })
    .from(payments)
    .leftJoin(users, eq(users.id, payments.userId))
    .leftJoin(decider, eq(decider.id, payments.decidedBy))
    .orderBy(asc(sql`${payments.status} != 'pending'`), desc(payments.createdAt), desc(payments.id))
    .limit(200)
    .all();

  return rows.map(row => ({
    ...summaryOf(row),
    member: {
      id: row.userId,
      name: row.memberName || row.memberEmail || 'Deleted member',
      email: row.memberEmail ?? '',
    },
    decidedBy: row.method === 'usdt_tron' ? 'TRON verification' : row.deciderName,
  }));
}
